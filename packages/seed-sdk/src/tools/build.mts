import { createHash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, posix, relative, resolve } from 'node:path';
import { build, type BuildOptions } from 'esbuild';
import { compile } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';
import { fileURLToPath } from 'node:url';
import { capabilityPackageMetadata, type CapabilityDefinition } from '../capability.js';
import { createPluginI18n, resolvePluginLocalizedMetadata, resolvePluginTranslationReferences, type PluginTranslations } from '../i18n.js';
import {
  MAX_THEME_TOTAL_CSS_BYTES,
  assertValidThemeCss,
  normalizeThemeCss,
  utf8ByteLength,
  validateThemeVariants,
  type SeedResolvedThemeVariant,
  type SeedThemeVariantDeclaration,
} from '../theme-package.js';
import { safePath, type BuiltPluginManifest, type PluginResource } from './manifest.mjs';

export type BuildPluginOptions = {
  root?: string;
  runtime?: BuiltPluginManifest['runtime'];
  view?: string;
  service?: string;
  styles?: string;
  outdir?: string;
  resources?: PluginResource[];
  serviceOptions?: BuildOptions;
  capabilities?: string;
};

export type BuildThemeOptions = {
  root?: string;
  outdir?: string;
  resources?: PluginResource[];
};

const sdkPackages = [
  '@motus-ai/seed-sdk',
  '@motus-ai/seed-sdk/react',
  '@motus-ai/seed-sdk/primitives',
  '@motus-ai/seed-sdk/patterns',
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
];
const coreFiles = new Set(['manifest.json', 'main.js', 'styles.css', 'metadata.json']);
const textResourceExtensions = new Set([
  '.css',
  '.csv',
  '.htm',
  '.html',
  '.json',
  '.md',
  '.markdown',
  '.svg',
  '.tsv',
  '.txt',
  '.xml',
  '.yaml',
  '.yml',
]);

function normalizeResource(path: string, body: Buffer): Buffer {
  if (!textResourceExtensions.has(extname(path).toLowerCase())) return body;
  if (!isUtf8(body)) throw new Error('Text resources must be UTF-8: ' + path);
  return Buffer.from(body.toString('utf8').replace(/\r\n?/g, '\n'));
}

/** Executes author code; do not use for installed package inspection. */
export async function readPluginCapabilities({ root = process.cwd(), entry = 'src/capabilities.ts' } = {}): Promise<CapabilityDefinition[]> {
  const compiled = await build({
    absWorkingDir: resolve(root),
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    logLevel: 'silent',
  });
  const module = await import(
    'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64')
  ) as { capabilities: CapabilityDefinition[] };
  if (
    !Array.isArray(module.capabilities) ||
    new Set(module.capabilities.map((item) => item.id)).size !== module.capabilities.length
  )
    throw new Error('Invalid capability metadata entry.');
  return module.capabilities;
}

async function bundleGraph(root: string, entry: string, role: 'view' | 'service', options: BuildOptions = {}) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    format: 'cjs',
    platform: role === 'view' ? 'browser' : (options.platform ?? 'node'),
    target: role === 'view' ? 'chrome130' : 'node24',
    external: sdkPackages,
    mainFields: ['module', 'main'],
    packages: 'bundle',
    logLevel: 'silent',
    define: { 'import.meta.url': '__seedPluginUrl' },
    ...options,
    write: false,
    metafile: true,
    plugins: [{
      name: 'seed-runtime-boundary',
      setup(build) {
        build.onResolve({ filter: /^@motus-ai\/seed-sdk\/tools(?:\/|$)/ }, () => ({
          errors: [{ text: 'SDK tools are only available to author build scripts, not plugin runtime entries.' }],
        }));
      },
    }, ...(options.plugins ?? [])],
  });
  const external = Object.values(result.metafile.outputs)
    .flatMap((output) => output.imports)
    .filter((item) => item.external);
  if ((role === 'view' || options.platform === 'browser') && external.some((item) => !sdkPackages.includes(item.path)))
    throw new Error('Browser entry imports a non-SDK external module.');
  if (result.outputFiles.length !== 1)
    throw new Error('Each entry must build to one JavaScript graph. Declare non-code resources explicitly.');
  return result.outputFiles[0].text;
}

function factory(name: string, source: string, service: boolean) {
  return (
    'export function ' +
    name +
    '(modules' +
    (service ? ', hostRequire, __seedPluginUrl' : ', __seedPluginUrl') +
    ') {\n' +
    'const module = { exports: {} }; const exports = module.exports;\n' +
    'const require = (id) => { if (Object.hasOwn(modules, id)) return modules[id]; ' +
    (service ? 'return hostRequire(id);' : 'throw new Error("Module unavailable in view: " + id);') +
    ' };\n' +
    source +
    '\nreturn module.exports.default;\n}\n'
  );
}

async function buildStyles(root: string, viewCode: string, styles: string | undefined, pluginId: string) {
  const theme = fileURLToPath(import.meta.resolve('@motus-ai/seed-sdk/theme.css'));
  const tailwind = fileURLToPath(import.meta.resolve('tailwindcss/package.json'));
  const imports = [
    `@import ${JSON.stringify(resolve(dirname(tailwind), 'theme.css'))} layer(theme);`,
    `@layer utilities { @scope ([data-plugin-view-owner=${JSON.stringify(pluginId)}], [data-plugin-view-portal=${JSON.stringify(pluginId)}]) { @tailwind utilities source(none); } }`,
    `@import ${JSON.stringify(theme)};`,
    ...(styles ? [`@import ${JSON.stringify(resolve(root, styles))};`] : []),
  ].join('\n');
  const compiler = await compile(imports, { base: root, onDependency() {} });
  const scanner = new Scanner({ sources: compiler.sources });
  const candidates = [...scanner.scan(), ...scanner.scanFiles([{ content: viewCode, extension: 'js' }])];
  return Buffer.from(compiler.build(candidates));
}

async function bundleThemeCss(root: string, styleRelPath: string): Promise<Buffer> {
  const entryAbs = resolve(root, styleRelPath);
  const metadata = await lstat(entryAbs);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error('Theme stylesheet must be a regular file: ' + styleRelPath);
  }
  const styleDirPosix = posix.dirname(styleRelPath.replaceAll('\\', '/'));
  const result = await build({
    absWorkingDir: root,
    entryPoints: [styleRelPath],
    bundle: true,
    write: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'seed-theme-css-assets',
        setup(cssBuild) {
          cssBuild.onResolve({ filter: /.*/ }, (args) => {
            if (args.kind !== 'url-token') return;
            const raw = args.path.trim();
            if (!raw || raw.startsWith('#') || raw.startsWith('//') || raw.startsWith('/') || raw.includes(':')) {
              return { path: raw, external: true };
            }
            const cleanRef = raw.split('#', 1)[0]!.split('?', 1)[0]!;
            const suffix = raw.slice(cleanRef.length);
            const targetAbs = resolve(args.resolveDir, cleanRef);
            const targetRelFromRoot = relative(root, targetAbs).replaceAll('\\', '/');
            if (!safePath(targetRelFromRoot)) {
              return { path: raw, external: true };
            }
            const relFromStyle = styleDirPosix === '.' ? targetRelFromRoot : posix.relative(styleDirPosix, targetRelFromRoot);
            return { path: relFromStyle + suffix, external: true };
          });
        },
      },
    ],
  });
  if (result.outputFiles.length !== 1) {
    throw new Error('Theme stylesheet must bundle to a single CSS file: ' + styleRelPath);
  }
  return Buffer.from(normalizeThemeCss(result.outputFiles[0].text), 'utf8');
}

async function readManifestTranslations(root: string, sourceManifest: Record<string, unknown>, files: Map<string, Buffer>) {
  const declaration = sourceManifest.i18n as { defaultLocale: string; resources?: Record<string, string> } | undefined;
  const translations: PluginTranslations = { defaultLocale: declaration?.defaultLocale ?? 'en-US', resources: {} };
  if (declaration) {
    for (const [locale, path] of Object.entries(declaration.resources ?? {})) {
      if (!safePath(path) || !path.endsWith('.json') || coreFiles.has(path))
        throw new Error('Invalid translation resource path: ' + path);
      const source = resolve(root, path),
        metadata = await lstat(source);
      if (!metadata.isFile() || metadata.isSymbolicLink())
        throw new Error('Translations must be regular JSON files.');
      const body = normalizeResource(path, await readFile(source));
      files.set(path, body);
      translations.resources[locale] = JSON.parse(body.toString('utf8'));
    }
    createPluginI18n(translations);
    resolvePluginTranslationReferences(sourceManifest, translations, declaration.defaultLocale);
  } else {
    translations.resources['en-US'] = {};
  }
  return translations;
}

async function readCatalogLabels(root: string, fallback: string[]) {
  const project = await readFile(resolve(root, 'package.json'), 'utf8').then(
    (body) => JSON.parse(body),
    (error) => {
      if (error.code !== 'ENOENT') throw error;
      return {};
    },
  );
  const labels = project.keywords ?? fallback;
  if (
    !Array.isArray(labels) ||
    !labels.length ||
    labels.length > 3 ||
    new Set(labels).size !== labels.length ||
    labels.some((label) => typeof label !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(label))
  )
    throw new Error('Invalid package catalog labels.');
  return labels as string[];
}

async function writeBuildOutputAtomically(output: string, staging: string, files: Map<string, Buffer>) {
  for (const [path, body] of files) {
    const target = resolve(staging, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body);
  }
  const previous = output + '.previous-' + process.pid;
  const exists = await lstat(output).then(
    () => true,
    () => false,
  );
  if (exists) await rename(output, previous);
  try {
    await rename(staging, output);
  } catch (error) {
    if (exists) await rename(previous, output);
    throw error;
  }
  if (exists) await rm(previous, { recursive: true, force: true });
}

function resolveVariantLocalizedName(
  name: SeedThemeVariantDeclaration['name'],
  translations: PluginTranslations,
): { en_US: string; zh_Hans: string } {
  if (typeof name === 'string') return { en_US: name, zh_Hans: name };
  const resolved = resolvePluginLocalizedMetadata(name, translations) as { en_US: string; zh_Hans: string };
  return resolved;
}

export async function buildTheme({
  root = process.cwd(),
  outdir = 'dist',
  resources = [],
}: BuildThemeOptions = {}): Promise<{ output: string; manifest: BuiltPluginManifest }> {
  root = resolve(root);
  const sourceManifest = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  if (sourceManifest.kind !== 'theme') throw new Error('Theme builds require manifest.kind to be "theme".');
  for (const field of [
    'seed',
    'apiVersion',
    'runtime',
    'service',
    'resources',
    'publisherId',
    'labels',
    'capabilities',
    'caps',
    'management',
    'configurations',
    'detail_presentation',
    'permissions',
    'consumes',
    'sidecars',
    'organizationConfig',
  ]) {
    if (Object.hasOwn(sourceManifest, field)) throw new Error(`Theme manifest must not declare ${field}.`);
  }
  const validatedThemes = validateThemeVariants(sourceManifest.themes);
  if (!validatedThemes.ok) {
    throw new Error(validatedThemes.reasons.join(' '));
  }

  const output = resolve(root, outdir);
  if (output === root || relative(root, output).startsWith('..'))
    throw new Error('Build output must be a child directory of the theme project.');
  const staging = output + '.building-' + process.pid + '-' + Date.now();
  await mkdir(staging, { recursive: true });
  try {
    const files = new Map<string, Buffer>();
    const translations = await readManifestTranslations(root, sourceManifest, files);
    const themeCssPaths = new Set<string>();
    let totalCssBytes = 0;

    for (const variant of validatedThemes.value) {
      if (coreFiles.has(variant.style)) {
        throw new Error('Theme stylesheet path cannot overwrite core file: ' + variant.style);
      }
      if (themeCssPaths.has(variant.style)) continue;
      themeCssPaths.add(variant.style);
      const cssBuffer = await bundleThemeCss(root, variant.style);
      totalCssBytes += cssBuffer.byteLength;
      if (totalCssBytes > MAX_THEME_TOTAL_CSS_BYTES) {
        throw new Error(`Combined theme stylesheets exceed ${MAX_THEME_TOTAL_CSS_BYTES} byte limit.`);
      }
      files.set(variant.style, cssBuffer);
    }

    for (const resource of resources) {
      if (!safePath(resource.path) || coreFiles.has(resource.path) || files.has(resource.path))
        throw new Error('Invalid or duplicate resource path: ' + resource.path);
      const source = resolve(root, resource.source);
      const metadata = await lstat(source);
      if (!metadata.isFile() || metadata.isSymbolicLink())
        throw new Error('Resources must be regular files: ' + resource.source);
      files.set(resource.path, normalizeResource(resource.path, await readFile(source)));
    }

    const declaredPaths = new Set([...files.keys()].map((p) => p.normalize('NFC').toLowerCase()));
    for (const stylePath of themeCssPaths) {
      const cssText = files.get(stylePath)!.toString('utf8');
      if (utf8ByteLength(cssText) === 0) throw new Error('Theme stylesheet cannot be empty: ' + stylePath);
      assertValidThemeCss(cssText, { path: stylePath, declaredPaths });
    }

    const labels = await readCatalogLabels(root, ['design']);
    const resolvedThemes: SeedResolvedThemeVariant[] = validatedThemes.value.map((variant) => ({
      id: variant.id,
      name: resolveVariantLocalizedName(variant.name, translations),
      ...(variant.scope ? { scope: variant.scope } : {}),
      modes: variant.modes,
      style: variant.style,
      ...(variant.preview ? { preview: variant.preview } : {}),
      ...(variant.workbench ? { workbench: variant.workbench } : {}),
    }));
    files.set(
      'metadata.json',
      Buffer.from(
        JSON.stringify({ apiVersion: 2, kind: 'theme', capabilities: [], labels, themes: resolvedThemes }) + '\n',
      ),
    );

    const manifest: BuiltPluginManifest = {
      ...sourceManifest,
      id: String(sourceManifest.id ?? ''),
      version: String(sourceManifest.version ?? ''),
      kind: 'theme',
      apiVersion: 2,
      runtime: 'theme',
      service: false,
      themes: validatedThemes.value,
      resources: [...files].map(([path, body]) => ({ path, sha256: createHash('sha256').update(body).digest('hex') })),
    };
    files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
    await writeBuildOutputAtomically(output, staging, files);
    return { output, manifest };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function buildPlugin({
  root = process.cwd(),
  runtime = 'sandboxed-web',
  view = 'src/main.ts',
  service,
  styles,
  outdir = 'dist',
  resources = [],
  serviceOptions,
  capabilities,
}: BuildPluginOptions = {}): Promise<{ output: string; manifest: BuiltPluginManifest }> {
  root = resolve(root);
  const sourceManifest = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8'));
  if (sourceManifest.kind === 'theme') {
    return buildTheme({ root, outdir, resources });
  }
  if (!['sandboxed-web', 'native-host'].includes(runtime)) throw new Error('Invalid plugin build runtime.');
  if (runtime === 'native-host' && !service) throw new Error('A native plugin requires a service entry.');
  for (const field of [
    'seed',
    'apiVersion',
    'runtime',
    'service',
    'resources',
    'publisherId',
    'labels',
    'capabilities',
    'caps',
    'management',
    'configurations',
    'detail_presentation',
  ]) {
    if (Object.hasOwn(sourceManifest, field)) throw new Error(`Source manifest must not declare ${field}.`);
  }
  const viewCode = await bundleGraph(root, view, 'view');
  const serviceCode = service
    ? await bundleGraph(root, service, 'service', {
        ...serviceOptions,
        platform: runtime === 'sandboxed-web' ? 'browser' : 'node',
      })
    : undefined;
  const output = resolve(root, outdir);
  if (output === root || relative(root, output).startsWith('..'))
    throw new Error('Build output must be a child directory of the plugin project.');
  const staging = output + '.building-' + process.pid + '-' + Date.now();
  await mkdir(staging, { recursive: true });
  try {
    const translations: PluginTranslations = { defaultLocale: sourceManifest.i18n?.defaultLocale ?? 'en-US', resources: {} };
    const files = new Map<string, Buffer>([
      [
        'main.js',
        Buffer.from(
          'export const seedPluginBundleVersion = 2;\n' +
            factory('loadView', viewCode, false) +
            (serviceCode ? factory('loadService', serviceCode, true) : ''),
        ),
      ],
    ]);
    files.set('styles.css', await buildStyles(root, viewCode, styles, sourceManifest.id));
    if (sourceManifest.i18n) {
      const declaration = sourceManifest.i18n;
      for (const [locale, path] of Object.entries(declaration.resources ?? {}) as Array<[string, string]>) {
        if (!safePath(path) || !path.endsWith('.json') || coreFiles.has(path))
          throw new Error('Invalid translation resource path: ' + path);
        const source = resolve(root, path),
          metadata = await lstat(source);
        if (!metadata.isFile() || metadata.isSymbolicLink())
          throw new Error('Translations must be regular JSON files.');
        const body = normalizeResource(path, await readFile(source));
        files.set(path, body);
        translations.resources[locale] = JSON.parse(body.toString('utf8'));
      }
      createPluginI18n(translations);
      resolvePluginTranslationReferences(sourceManifest, translations, declaration.defaultLocale);
    }
    if (!sourceManifest.i18n) translations.resources['en-US'] = {};
    const capabilityEntry = capabilities ?? 'src/capabilities.ts';
    const hasCapabilities = await lstat(resolve(root, capabilityEntry)).catch((error) => {
      if (error.code !== 'ENOENT' || capabilities !== undefined) throw error;
    });
    const definitions = hasCapabilities ? await readPluginCapabilities({ root, entry: capabilityEntry }) : [];
    if (definitions.length && !service) throw new Error('Public capabilities require a service entry.');
    const project = await readFile(resolve(root, 'package.json'), 'utf8').then((body) => JSON.parse(body), (error) => {
      if (error.code !== 'ENOENT') throw error;
      return {};
    });
    const labels = project.keywords ?? ['other'];
    if (
      !Array.isArray(labels) ||
      !labels.length ||
      labels.length > 3 ||
      new Set(labels).size !== labels.length ||
      labels.some((label) => typeof label !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(label))
    )
      throw new Error('Invalid package catalog labels.');
    files.set(
      'metadata.json',
      Buffer.from(
        JSON.stringify({ apiVersion: 2, capabilities: capabilityPackageMetadata(definitions, translations), labels }) +
          '\n',
      ),
    );
    for (const resource of resources) {
      if (!safePath(resource.path) || coreFiles.has(resource.path) || files.has(resource.path))
        throw new Error('Invalid or duplicate resource path: ' + resource.path);
      const source = resolve(root, resource.source);
      const metadata = await lstat(source);
      if (!metadata.isFile() || metadata.isSymbolicLink())
        throw new Error('Resources must be regular files: ' + resource.source);
      files.set(resource.path, normalizeResource(resource.path, await readFile(source)));
    }
    const manifest: BuiltPluginManifest = {
      ...sourceManifest,
      apiVersion: 2,
      runtime,
      service: Boolean(service),
      resources: [...files].map(([path, body]) => ({ path, sha256: createHash('sha256').update(body).digest('hex') })),
    };
    files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
    for (const [path, body] of files) {
      const target = resolve(staging, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, body);
    }
    const previous = output + '.previous-' + process.pid;
    const exists = await lstat(output).then(
      () => true,
      () => false,
    );
    if (exists) await rename(output, previous);
    try {
      await rename(staging, output);
    } catch (error) {
      if (exists) await rename(previous, output);
      throw error;
    }
    if (exists) await rm(previous, { recursive: true, force: true });
    return { output, manifest };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}
