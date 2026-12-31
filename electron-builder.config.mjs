import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv } from 'vite';

const env = loadEnv('production', import.meta.dirname, 'MOTUSAI_');
const productName = 'MotusAI Seed';
const appId = 'com.motusai.seed';
const updateChannel = process.env.MOTUSAI_UPDATE_CHANNEL?.trim() || env.MOTUSAI_UPDATE_CHANNEL?.trim() || 'stable';
const releasePlatform = process.env.MOTUSAI_RELEASE_PLATFORM?.trim() || env.MOTUSAI_RELEASE_PLATFORM?.trim();
const seedCloudUrl = process.env.MOTUSAI_SEED_CLOUD_URL?.trim() || env.MOTUSAI_SEED_CLOUD_URL?.trim();
const distributionId = 'motusai';
const publishChannel = updateChannel === 'stable' ? 'latest' : 'beta';
const appResources = 'resources/app';
const appIconPng = `${appResources}/app-icon.png`;
const appIconIcns = `${appResources}/app-icon.icns`;
const appIconComposer = `${appResources}/app-icon.icon`;
const seedAppIconPng = `${appResources}/seedapp-icon.png`;
const seedAppIconIcns = `${appResources}/seedapp-icon.icns`;
const seedAppIconIco = `${appResources}/seedapp-icon.ico`;
const dmgBackground = 'resources/dmg/background.png';

if (updateChannel !== 'stable' && updateChannel !== 'beta')
  throw new Error('MOTUSAI_UPDATE_CHANNEL must be stable or beta.');
if (!/^(mac-(arm64|x64|universal)|win-(x64|arm64)|linux-(x64|arm64))$/.test(releasePlatform || '')) {
  throw new Error('MOTUSAI_RELEASE_PLATFORM must identify the packaged update target.');
}
let updateUrl;
try {
  const cloud = new URL(seedCloudUrl || '');
  if (!['https:', 'http:'].includes(cloud.protocol) || cloud.username || cloud.password || cloud.search || cloud.hash) {
    throw new Error('invalid Seed Cloud URL');
  }
  cloud.pathname = `${cloud.pathname.replace(/\/+$/, '')}/updates/${encodeURIComponent(distributionId)}/${updateChannel}/${releasePlatform}`;
  updateUrl = cloud.toString().replace(/\/$/, '');
} catch {
  throw new Error('MOTUSAI_SEED_CLOUD_URL must be a valid HTTP or HTTPS URL before packaging.');
}
for (const asset of [appIconPng, seedAppIconPng, seedAppIconIco]) {
  if (!existsSync(resolve(import.meta.dirname, asset))) {
    throw new Error(`Missing generated icon asset: ${asset}. Run npm run icons:generate.`);
  }
}
if (process.platform === 'darwin') {
  for (const asset of [appIconIcns, appIconComposer, seedAppIconIcns, dmgBackground]) {
    if (!existsSync(resolve(import.meta.dirname, asset))) {
      throw new Error(`Missing macOS packaging asset: ${asset}.`);
    }
  }
}

export default {
  appId,
  productName,
  directories: { output: 'release' },
  electronDist: 'node_modules/electron/dist',
  asar: true,
  asarUnpack: ['node_modules/@native-audio-node/**', 'node_modules/@esbuild/**', 'node_modules/sherpa-onnx-node/**', 'node_modules/sherpa-onnx-*/**'],
  files: ['dist/renderer/**/*', 'dist/electron/**/*', 'package.json', '!node_modules/audiotee/**'],
  protocols: [
    { name: `${productName} sign-in`, schemes: [appId] },
    { name: `${productName} deep links`, schemes: ['motusai-seed'] },
  ],
  extraResources: [
    { from: appResources, to: 'app' },
    { from: 'dist/workbench-sandbox', to: 'dist/workbench-sandbox' },
    { from: 'resources/agent-plugin/skills', to: 'agent-skills' },
    { from: 'resources/models/voiceprint', to: 'models/voiceprint' },
    ...(process.platform === 'darwin'
      ? [
          { from: 'node_modules/audiotee/bin/audiotee', to: 'audio/audiotee' },
          { from: 'node_modules/audiotee/README.md', to: 'audio/audiotee-README.md' },
          { from: 'dist/native/macos/seed-location.node', to: 'native/seed-location.node' },
        ]
      : []),
  ],
  publish: [{ provider: 'generic', url: updateUrl, channel: publishChannel }],
  mac: {
    icon: appIconComposer,
    category: 'public.app-category.productivity',
    target: ['dmg', 'zip'],
    artifactName: 'MotusAI-Seed-${version}-mac-${arch}.${ext}',
    // Match Electron's lproj directory names so the Dock reads the same names.
    extraResources: [
      { from: 'resources/macos', to: '.' },
      { from: seedAppIconIcns, to: 'seedapp-icon.icns' },
    ],
    extendInfo: {
      CFBundleDevelopmentRegion: 'en',
      CFBundleDocumentTypes: [
        {
          CFBundleTypeName: 'MotusAI Seed Workbench App',
          CFBundleTypeRole: 'Editor',
          LSHandlerRank: 'Owner',
          CFBundleTypeIconFile: 'seedapp-icon.icns',
          LSItemContentTypes: ['com.motusai.seed.seedapp'],
          CFBundleTypeExtensions: ['seedapp'],
        },
      ],
      UTExportedTypeDeclarations: [
        {
          UTTypeIdentifier: 'com.motusai.seed.seedapp',
          UTTypeDescription: 'MotusAI Seed Workbench App',
          UTTypeIconFile: 'seedapp-icon.icns',
          UTTypeConformsTo: ['public.data'],
          UTTypeTagSpecification: {
            'public.filename-extension': ['seedapp'],
            'public.mime-type': ['application/x-motusai-seedapp'],
          },
        },
      ],
      NSMicrophoneUsageDescription: `${productName} uses the microphone only when you start a recording from your connected MotusAI workspace.`,
      NSAudioCaptureUsageDescription: `${productName} captures system audio only when you explicitly select system audio or mixed audio for a recording.`,
      NSLocationWhenInUseUsageDescription: `${productName} uses your approximate location only when you ask for local information such as weather, travel, or nearby services.`,
      NSLocationUsageDescription: `${productName} uses your approximate location only when you ask for local information such as weather, travel, or nearby services.`,
      NSDesktopFolderUsageDescription: `${productName} needs access to your Desktop folder to read or process local files you attach or select.`,
      NSDocumentsFolderUsageDescription: `${productName} needs access to your Documents folder to read or process local files you attach or select.`,
      NSDownloadsFolderUsageDescription: `${productName} needs access to your Downloads folder to read or process local files you attach or select.`,
      NSRemovableVolumesUsageDescription: `${productName} needs access to removable volumes to read or process local files you attach or select.`,
    },
  },
  dmg: {
    icon: appIconIcns,
    background: dmgBackground,
    iconSize: 80,
    window: { width: 512, height: 307 },
    contents: [
      { x: 130, y: 128 },
      { x: 372, y: 128, type: 'link', path: '/Applications' },
    ],
  },
  win: {
    icon: appIconPng,
    target: ['nsis'],
    artifactName: 'MotusAI-Seed-${version}-win-${arch}.${ext}',
    fileAssociations: [
      {
        ext: 'seedapp',
        name: 'MotusAISeed.WorkbenchApp',
        description: 'MotusAI Seed Workbench App',
        icon: seedAppIconIco,
      },
    ],
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: productName,
    uninstallDisplayName: '${productName} ${version}',
  },
  linux: {
    // The existing multi-resolution source converts to standard hicolor PNG sizes.
    // A single 1024px PNG only installs an unindexed 1024x1024 theme directory.
    icon: appIconIcns,
    syncDesktopName: true,
    category: 'Utility',
    maintainer: 'MotusAI <dzj@enrich.ltd>',
    target: ['AppImage', 'deb'],
    artifactName: 'MotusAI-Seed-${version}-linux-${arch}.${ext}',
    fileAssociations: [
      {
        ext: 'seedapp',
        name: 'MotusAI Seed Workbench App',
        mimeType: 'application/x-motusai-seedapp',
      },
    ],
  },
  // DEB's ${arch} expands to amd64; keep the shared release target as linux-x64.
  deb: { artifactName: `MotusAI-Seed-\${version}-${releasePlatform}.\${ext}` },
};
