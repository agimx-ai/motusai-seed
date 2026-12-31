import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  WORKBENCH_API_VERSION,
  WorkbenchManifestSchema,
  type DataCatalog,
  type WorkbenchManifest,
} from './contracts.js';
import {
  WORKBENCH_AGENTS_MD,
  WORKBENCH_REACT_DTS,
  WORKBENCH_SDK_DTS,
  WORKBENCH_UI_CATALOG_MD,
  WORKBENCH_UI_DTS,
  formatDataCatalogMarkdown,
} from './runtime-docs.js';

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

const DEFAULT_CAPABILITIES_DTS = `// Built-in & authorized Seed host capability contracts for Workbench micro-apps.
export type SeedBrowserTabSummary = {
  id: string;
  title: string;
  url: string;
  active: boolean;
};

export type SeedBrowserPlaybookInputSpec = {
  key: string;
  label: string;
  type: 'string' | 'number' | 'date';
  default?: string;
  example?: string;
};

export type SeedBrowserPlaybookOutputSpec = {
  key: string;
  kind: 'table' | 'file' | 'receipt';
  label: string;
  accept?: string[];
};

export type SeedBrowserPlaybookSummary = {
  id: string;
  name: string;
  description: string;
  site_origin: string;
  start_url: string;
  risk_level: 'read' | 'write' | 'external_impact';
  inputs: SeedBrowserPlaybookInputSpec[];
  outputs: SeedBrowserPlaybookOutputSpec[];
  step_count: number;
  created_at: string;
  updated_at: string;
  last_run_at?: string;
  run_count: number;
};

export type SeedBrowserTableOutput = {
  title?: string;
  columns: string[];
  row_count: number;
  rows: Array<Record<string, string>>;
};

export type SeedBrowserPlaybookDownload = {
  filename: string;
  save_path: string;
  mime_type?: string;
  url?: string;
};

export type SeedBrowserPlaybookRunResult = {
  ok: boolean;
  playbook_id: string;
  playbook_name: string;
  run_mode: 'deterministic' | 'healed';
  steps_total: number;
  steps_executed: number;
  outputs: Record<
    string,
    | SeedBrowserTableOutput
    | { item_count: number; items: string[] }
    | { text: string }
    | SeedBrowserPlaybookDownload
    | SeedBrowserPlaybookDownload[]
    | unknown
  >;
  downloads: SeedBrowserPlaybookDownload[];
  tab_id?: string;
  final_url: string;
  final_title: string;
  error?: string;
};

export type SeedBrowserNavigateArgs = {
  action?: 'goto' | 'back' | 'forward' | 'reload' | 'wait';
  tab_id?: string;
  url?: string;
  wait_for_text?: string;
  wait_for_selector?: string;
  timeout_ms?: number;
  required?: boolean;
};

export type SeedBrowserRunPlaybookArgs = {
  playbook_id?: string;
  yaml?: string;
  params?: Record<string, unknown>;
  tab_id?: string;
  background?: boolean;
  silent_background?: boolean;
  on_login_required?: 'handover' | 'fail';
  keep_tab_open?: boolean;
  tab_ttl_ms?: number;
};

export type SeedBrowserSavePlaybookArgs = {
  yaml: string;
  id?: string;
};

export type SeedBrowserSavePlaybookResult = {
  ok: boolean;
  playbook: SeedBrowserPlaybookSummary;
  yaml: string;
};

export type SeedBrowserCapabilityMethods = {
  open: {
    args: { tab_id?: string; url?: string; new_tab?: boolean; focus_window?: boolean };
    result: { ok: true; tab_id: string; url: string; title: string; opened_view: boolean };
  };
  tabs: {
    args: { action: 'list' | 'new' | 'switch' | 'close'; tab_id?: string; url?: string; background?: boolean };
    result: { active_tab_id: string | null; created_tab_id?: string; tabs: SeedBrowserTabSummary[] };
  };
  navigate: {
    args: SeedBrowserNavigateArgs;
    result: { tab_id: string; url: string; title: string; loaded: boolean };
  };
  snapshot: {
    args: { tab_id?: string; include_offscreen?: boolean; max_elements?: number };
    result: {
      tab_id: string;
      url: string;
      title: string;
      is_login_page: boolean;
      element_count: number;
      elements: Array<{ ref: string; role: string; name: string; value?: string }>;
      text_excerpt: string;
    };
  };
  screenshot: {
    args: {
      tab_id?: string;
      ref?: string;
      selector?: string;
      annotate_refs?: boolean;
      format?: 'jpeg' | 'png';
      quality?: number;
      timeout_ms?: number;
    };
    result: { tab_id: string; url: string; title: string; mime_type: string; image_base64: string };
  };
  capture_long_screenshot: {
    args: {
      tab_id?: string;
      target?: string;
      scroll_container?: string;
      max_frames?: number;
      max_height?: number;
      step_px?: number;
      wait_ms?: number;
      timeout_ms?: number;
      frame_timeout_ms?: number;
      end_marker_text?: string;
      end_marker_selector?: string;
      format?: 'jpeg' | 'png';
      quality?: number;
      include_base64?: boolean;
    };
    result: {
      ok: true;
      tab_id: string;
      url: string;
      title: string;
      save_path: string;
      mime_type: 'image/jpeg' | 'image/png';
      width: number;
      height: number;
      css_width: number;
      css_height: number;
      frames_captured: number;
      reached_end: boolean;
      stop_reason: string;
      truncated_reason?: string;
      displacements: Array<Record<string, unknown>>;
      total_duration_ms: number;
      image_base64?: string;
    };
  };
  diagnostics: {
    args: { domain?: string; tab_id?: string; kind?: string; limit?: number };
    result: { count: number; events: Array<Record<string, unknown>> };
  };
  read: {
    args: {
      tab_id?: string;
      mode?: 'markdown' | 'text' | 'console' | 'network' | 'media';
      selector?: string;
      max_chars?: number;
      inspect_manifests?: boolean;
    };
    result: {
      tab_id: string;
      url: string;
      title: string;
      content: string;
      entries?: unknown[];
      media?: {
        tab_id: string;
        url: string;
        title: string;
        drm_detected: boolean;
        resources: Array<{
          resource_id: string;
          url: string;
          kind: 'video' | 'audio' | 'manifest_hls' | 'manifest_dash' | 'media';
          format: string;
          mime_type: string;
          filename_hint?: string;
          content_length?: number;
          is_partial_range: boolean;
          request_count: number;
          drm_protected: boolean;
          source: 'network' | 'dom' | 'metadata' | 'manifest_variant';
          width?: number;
          height?: number;
          bandwidth?: number;
          codecs?: string;
          language?: string;
          label?: string;
          observed_at: string;
        }>;
      };
    };
  };
  save_media: {
    args: {
      tab_id?: string;
      resource_id?: string;
      url?: string;
      filename?: string;
      max_bytes?: number;
      timeout_ms?: number;
    };
    result: {
      ok: true;
      tab_id: string;
      resource_id: string;
      url: string;
      save_path: string;
      filename: string;
      mime_type: string;
      bytes: number;
      duration_ms: number;
      assembled_segments?: number;
    };
  };
  handover: {
    args: {
      tab_id?: string;
      reason: 'login' | 'captcha' | 'payment' | 'two_factor' | 'manual';
      message: string;
      wait_for_url_change?: boolean;
      open_view?: boolean;
      timeout_ms?: number;
    };
    result: { resumed: boolean; reason: string; url: string; title: string };
  };
  list_playbooks: {
    args: Record<string, never>;
    result: { playbooks: SeedBrowserPlaybookSummary[] };
  };
  run_playbook: {
    args: SeedBrowserRunPlaybookArgs;
    result: SeedBrowserPlaybookRunResult;
  };
  save_playbook: {
    args: SeedBrowserSavePlaybookArgs;
    result: SeedBrowserSavePlaybookResult;
  };
};

export type SeedBuiltinCapabilityContract = {
  browser: SeedBrowserCapabilityMethods;
};

export type SeedCapabilityMap = {
  browser: {
    [M in keyof SeedBrowserCapabilityMethods]: (
      args?: SeedBrowserCapabilityMethods[M]['args'],
    ) => Promise<SeedBrowserCapabilityMethods[M]['result']>;
  };
} & Record<string, Record<string, (args?: Record<string, unknown>) => Promise<unknown>>>;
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
  const manifestPath = join(rootDir, 'workbench.json');
  const tmpPath = join(rootDir, `workbench.json.${randomUUID()}.tmp`);
  try {
    await writeFile(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
    await rename(tmpPath, manifestPath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Layer-1 deterministic scaffolder & self-healing synchronizer (<50ms).
 * Safely initializes _runtime/* read-only contracts, AGENTS.md and workbench.json.
 * Per-app Git repositories live inside each apps/<appId>/.git directory.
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

  const initialized = !fs.existsSync(join(rootDir, 'workbench.json'));

  await Promise.all([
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
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') {
      manifest = {
        schemaVersion: 1,
        workbenchApiVersion: WORKBENCH_API_VERSION,
        apps: [],
      };
      await writeWorkbenchManifest(rootDir, manifest);
    } else {
      throw error;
    }
  }

  return {
    rootDir,
    initialized,
    manifest,
    durationMs: Math.round(performance.now() - startedAt),
  };
}
