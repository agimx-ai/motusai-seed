import { z } from 'zod';
import { seedLocalizedTextSchema, seedPluginLabels, type SeedPluginLabel } from './plugin-manifest';
import { seedVersionPattern } from './seed-version';

export const serverUrlSchema = z
  .string()
  .trim()
  .min(1)
  .transform((value, context) => {
    try {
      const url = new URL(value);
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error('unsupported protocol');
      if (url.username || url.password || url.search || url.hash) throw new Error('unexpected URL components');
      url.pathname = url.pathname.replace(/\/+$/, '');
      return url.toString().replace(/\/$/, '');
    } catch {
      context.addIssue({ code: 'custom', message: '请输入有效的 HTTP 或 HTTPS 服务地址。' });
      return z.NEVER;
    }
  });

const httpUrlSchema = z
  .string()
  .url()
  .refine((value) => ['http:', 'https:'].includes(new URL(value).protocol));

export const seedDistributionSchema = z
  .object({
    ver: z.literal(3),
    dist_id: z.string().min(1).max(128),
    auth: z
      .object({
        issuer: httpUrlSchema,
        client_id: z.string().min(1).max(128),
        redirect_uri: z.string().regex(/^[a-z][a-z0-9]*(?:\.[a-z0-9]+)+:\/oauth\/callback$/i),
        authorization_endpoint: httpUrlSchema,
        token_endpoint: httpUrlSchema,
        userinfo_endpoint: httpUrlSchema,
        revocation_endpoint: httpUrlSchema,
      })
      .strict(),
    market_url: httpUrlSchema.nullable(),
    update_url: httpUrlSchema.nullable(),
    events_url: httpUrlSchema,
    exp: z.number().int().positive(),
  })
  .strict();

const seedDistributionEventBaseSchema = z.object({
  ver: z.literal(1),
  dist_id: z.string().min(1).max(128),
  revision: z.string().uuid(),
  occurred_at: z.string().datetime(),
});

export const seedDistributionEventSchema = z.discriminatedUnion('type', [
  seedDistributionEventBaseSchema.extend({ type: z.literal('announcement.changed') }),
  seedDistributionEventBaseSchema.extend({ type: z.literal('plugin.catalog.changed') }),
  seedDistributionEventBaseSchema.extend({ type: z.literal('feature.flags.changed') }),
  seedDistributionEventBaseSchema.extend({ type: z.literal('experience.articles.changed') }),
  seedDistributionEventBaseSchema.extend({ type: z.literal('obsidian.release.changed') }),
  seedDistributionEventBaseSchema.extend({
    type: z.literal('client.release.changed'),
    channel: z.enum(['stable', 'beta']),
    platform: z.enum(['win-x64', 'win-arm64', 'mac-x64', 'mac-arm64', 'mac-universal', 'linux-x64', 'linux-arm64']),
    version: z
      .string()
      .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
      .max(80),
  }),
]);

export const signedSeedDistributionSchema = z
  .object({
    alg: z.literal('EdDSA'),
    kid: z.string().min(1).max(128),
    payload: seedDistributionSchema,
    sig: z.string().min(1),
  })
  .strict();

export const auditQuerySchema = z
  .object({
    query: z.string().max(500).optional(),
    category: z.enum(['all', 'capabilities', 'permissions', 'plugins', 'system']).optional(),
    status: z.enum(['all', 'attention']).optional(),
    risk: z.enum(['all', 'read', 'write', 'control']).optional(),
    cursor: z.string().max(1_000).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

const pluginAuditMetadataSchema = z
  .object({
    client_id: z.string().trim().min(1).max(128).optional(),
    client_name: z.string().trim().min(1).max(100).optional(),
    workspace_id: z.string().trim().min(1).max(128).optional(),
    conversation_id: z.string().trim().min(1).max(256).optional(),
    model_profile_id: z.string().trim().min(1).max(128).optional(),
    thinking_level: z.string().trim().min(1).max(32).optional(),
    duration_ms: z.number().int().nonnegative().max(86_400_000).optional(),
    input_length: z.number().int().nonnegative().max(10_000_000).optional(),
    output_length: z.number().int().nonnegative().max(10_000_000).optional(),
    attachment_count: z.number().int().nonnegative().max(100).optional(),
    provider_plugin_id: z.string().trim().min(1).max(128).optional(),
    capability_id: z.string().trim().min(1).max(128).optional(),
    capability_method: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const pluginAuditRecordSchema = z
  .object({
    operation: z
      .string()
      .regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){0,3}$/)
      .max(80),
    outcome: z.enum(['allowed', 'denied', 'failed']),
    visibility: z.enum(['activity', 'technical']).optional(),
    summary: seedLocalizedTextSchema(500).optional(),
    risk: z.enum(['read', 'write', 'control']).optional(),
    run_id: z.string().trim().min(1).max(256).optional(),
    request_id: z.string().trim().min(1).max(256).optional(),
    error_code: z
      .string()
      .regex(/^[a-z][a-z0-9_.-]{0,127}$/)
      .optional(),
    metadata: pluginAuditMetadataSchema.optional(),
  })
  .strict();

export const terminalLogUploadRangeSchema = z
  .object({
    days: z.union([z.literal(1), z.literal(3), z.literal(7)]),
    includeLatestRecording: z.boolean().optional(),
  })
  .strict();

const catalogMethodSchema = z
  .object({
    name: z.string(),
    description: seedLocalizedTextSchema(500).optional(),
    risk: z.enum(['read', 'write', 'control']),
  })
  .strict();

const catalogCapabilitySchema = z
  .object({
    id: z.string(),
    version: z.number().int().positive(),
    exposure: z.enum(['terminal', 'plugin', 'local']).optional(),
    description: seedLocalizedTextSchema(1_000).optional(),
    methods: z.array(catalogMethodSchema),
  })
  .strict();

const catalogWireLabelsSchema = z
  .array(z.string().min(1).max(40))
  .min(1)
  .max(3)
  .transform((labels): SeedPluginLabel[] => {
    const known = new Set<string>(seedPluginLabels);
    const out: SeedPluginLabel[] = [];
    for (const label of labels) {
      if (!known.has(label)) continue;
      const typed = label as SeedPluginLabel;
      if (!out.includes(typed)) out.push(typed);
      if (out.length === 3) break;
    }
    return out.length ? out : ['other'];
  });

const themeHexColorPattern = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const themeSwatchTripleSchema = z.tuple([
  z.string().regex(themeHexColorPattern),
  z.string().regex(themeHexColorPattern),
  z.string().regex(themeHexColorPattern),
]);
const catalogWorkbenchStyleDescriptorSchema = z.object({
  surface: z.enum(['flat', 'elevated', 'glass', 'wireframe', 'paper']).optional(),
  density: z.enum(['airy', 'balanced', 'compact']).optional(),
  radius: z.enum(['sharp', 'rounded', 'soft']).optional(),
  accentStyle: z.enum(['monochrome', 'subtle', 'vivid']).optional(),
  typography: z.enum(['sans', 'serif', 'mono']).optional(),
  chartColors: z.array(z.string().regex(themeHexColorPattern)).min(1).max(8).optional(),
});
const catalogThemeVariantSchema = z.object({
  id: z.string().min(1).max(64),
  name: seedLocalizedTextSchema(100),
  scope: z.enum(['app', 'workbench']).optional(),
  modes: z.array(z.enum(['light', 'dark'])).min(1).max(2),
  style: z.string().min(1).max(512),
  preview: z
    .object({
      light: themeSwatchTripleSchema.optional(),
      dark: themeSwatchTripleSchema.optional(),
    })
    .optional(),
  workbench: catalogWorkbenchStyleDescriptorSchema.optional(),
});

const seedCatalogOrganizationGrantSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1).max(120),
    display_name: z.string().min(1).max(120).nullable().optional(),
    description: z.string().min(1).max(500).nullable().optional(),
    plugin_name: seedLocalizedTextSchema(100).optional(),
    plugin_description: seedLocalizedTextSchema(500).optional(),
    icon_url: z.string().min(1).max(512).nullable().optional(),
    icon_dark_url: z.string().min(1).max(512).nullable().optional(),
  })
  .transform(({ display_name, description, plugin_name, plugin_description, icon_url, icon_dark_url, ...org }) => ({
    ...org,
    ...(display_name ? { displayName: display_name } : {}),
    ...(description ? { description } : {}),
    ...(plugin_name ? { pluginName: plugin_name } : {}),
    ...(plugin_description ? { pluginDescription: plugin_description } : {}),
    ...(icon_url ? { iconUrl: icon_url } : {}),
    ...(icon_dark_url ? { iconDarkUrl: icon_dark_url } : {}),
  }));

const seedCatalogPluginWireSchema = z
  .object({
    plugin_id: z.string(),
    kind: z.enum(['plugin', 'theme']).optional().default('plugin'),
    visibility: z.enum(['public', 'organization']),
    organization: z.object({ id: z.string().uuid(), name: z.string().min(1).max(120) }).nullable(),
    organizations: z.array(seedCatalogOrganizationGrantSchema).min(1).optional(),
    name: seedLocalizedTextSchema(100),
    description: seedLocalizedTextSchema(500),
    readme: seedLocalizedTextSchema(5 * 1024 * 1024).optional(),
    labels: catalogWireLabelsSchema,
    publisher_id: z.string(),
    publisher_type: z.enum(['official', 'community']),
    latest_version: z.string(),
    package_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    package_size: z.number().int().positive(),
    api_version: z.literal('2'),
    min_seed_version: z.string().regex(seedVersionPattern).nullable(),
    runtime_kind: z.enum(['sandboxed-web', 'native-host', 'theme']),
    themes: z.array(catalogThemeVariantSchema).min(1).max(12).optional(),
    permissions: z.array(z.string()),
    capabilities: z.array(catalogCapabilitySchema),
    compatible: z.boolean(),
    published_at: z.string(),
    icon_url: z.string().min(1).max(512).nullable(),
    icon_dark_url: z.string().min(1).max(512).nullable(),
    download_url: z.string().min(1).max(512),
    platform: z.enum(['darwin', 'win32', 'linux']),
    architecture: z.enum(['arm64', 'x64']),
  })
  .refine((plugin) => (plugin.visibility === 'public' ? plugin.organization === null : plugin.organization !== null), {
    path: ['organization'],
    message: 'Enterprise plugins require exactly one enterprise',
  })
  .transform(
    ({
      plugin_id,
      publisher_id,
      publisher_type,
      latest_version,
      package_sha256,
      package_size,
      api_version,
      min_seed_version,
      runtime_kind,
      compatible,
      published_at,
      icon_url,
      icon_dark_url,
      download_url,
      platform,
      architecture,
      ...plugin
    }) => ({
      ...plugin,
      id: plugin_id,
      publisher: publisher_id,
      publisherType: publisher_type,
      latestVersion: latest_version,
      packageSha256: package_sha256,
      packageSize: package_size,
      apiVersion: api_version,
      minSeedVersion: min_seed_version,
      runtimeKind: runtime_kind,
      compatible,
      publishedAt: published_at,
      iconUrl: icon_url ?? undefined,
      iconDarkUrl: icon_dark_url ?? undefined,
      versions: [
        {
          version: latest_version,
          platform,
          architecture,
          packageSha256: package_sha256,
          packageSize: package_size,
          apiVersion: api_version,
          minSeedVersion: min_seed_version,
          runtimeKind: runtime_kind,
          permissions: plugin.permissions,
          capabilities: plugin.capabilities,
          publishedAt: published_at,
          downloadUrl: download_url,
        },
      ],
    }),
  );

export const seedCatalogResponseSchema = z
  .object({
    items: z.array(seedCatalogPluginWireSchema).superRefine((items, context) => {
      const ids = new Set<string>();
      for (const [index, item] of items.entries()) {
        if (ids.has(item.id))
          context.addIssue({ code: 'custom', path: [index, 'plugin_id'], message: `重复插件：${item.id}` });
        ids.add(item.id);
      }
    }),
    next_cursor: z.string().nullable(),
  })
  .strict();

export const seedDebugOrganizationsResponseSchema = z.object({
  items: z.array(
    z
      .object({
        id: z.string().uuid(),
        name: z.string().min(1).max(120),
        slug: z.string().min(1).max(120),
        granted_plugin_count: z.number().int().nonnegative(),
        is_member: z.boolean().optional(),
      })
      .transform(({ granted_plugin_count, is_member, ...item }) => ({
        ...item,
        grantedPluginCount: granted_plugin_count,
        ...(is_member !== undefined ? { isMember: is_member } : {}),
      })),
  ),
});

export const pluginIdSchema = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/);

export const mountPluginViewSchema = z
  .object({
    pluginId: pluginIdSchema,
    token: z.string().uuid(),
    background: z.boolean().optional(),
    surface: z.enum(['page', 'popover']).optional(),
  })
  .strict();

export const installPluginSchema = z
  .object({
    pluginId: pluginIdSchema,
    version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
  })
  .strict();

export const workbenchAttachmentSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('image'),
      name: z.string().min(1).max(200),
      mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
      data: z.string().min(1).max(6_000_000),
      size: z.number().int().min(0).max(20_000_000),
      path: z.string().min(1).max(2_048).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('text'),
      name: z.string().min(1).max(200),
      mimeType: z.string().min(1).max(120),
      content: z.string().min(1).max(24_000),
      size: z.number().int().min(0).max(20_000_000),
      path: z.string().min(1).max(2_048).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('local_file'),
      path: z.string().min(1).max(2_048),
      name: z.string().min(1).max(255),
      mimeType: z.string().max(160),
      size: z.number().int().min(0),
    })
    .strict(),
  z
    .object({
      kind: z.literal('dataset'),
      datasetId: z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/),
      displayName: z.string().min(1).max(200),
      providerPluginId: z.string().min(1).max(128).optional(),
      providerName: z.string().max(200).optional(),
      description: z.string().max(1_000).optional(),
      sourceKind: z
        .enum([
          'sql_db',
          'rest_api',
          'wecom_smartsheet',
          'excel_import',
          'materialized',
          'managed_collection',
        ])
        .optional(),
      collectionScope: z.enum(['org', 'plugin', 'workbench']).optional(),
      cachePolicy: z
        .object({
          kind: z.enum(['no_store', 'ttl', 'allow_local']),
          ttl_seconds: z.number().int().min(1).max(30 * 86_400).optional(),
        })
        .strict()
        .optional(),
      operations: z.array(z.enum(['read', 'aggregate'])).max(4).optional(),
      managedOperations: z
        .array(z.enum(['read', 'aggregate', 'create', 'update', 'delete']))
        .max(8)
        .optional(),
      fields: z
        .array(
          z
            .object({
              name: z.string().min(1).max(128),
              label: z.string().min(1).max(200),
              type: z.string().min(1).max(64),
              filterable: z.boolean().optional(),
              sortable: z.boolean().optional(),
              masked: z.boolean().optional(),
              enum_values: z.array(z.string().max(120)).max(64).optional(),
              asset: z
                .object({
                  allowed_mime_types: z.array(z.string().max(120)).max(24).optional(),
                  max_bytes: z.number().int().positive().optional(),
                })
                .strict()
                .optional(),
            })
            .strict(),
        )
        .max(200)
        .optional(),
      relations: z
        .array(
          z
            .object({
              id: z.string().max(128).optional(),
              from_dataset_id: z.string().min(1).max(128),
              from_field: z.string().min(1).max(128),
              to_dataset_id: z.string().min(1).max(128),
              to_field: z.string().min(1).max(128),
              cardinality: z.enum(['many_to_one', 'one_to_many', 'one_to_one']),
              label: z.string().max(200),
              description: z.string().max(1_000).optional(),
            })
            .strict(),
        )
        .max(40)
        .optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('workbench'),
      source: z.enum(['local', 'cloud']),
      refId: z.string().min(1).max(256),
      appId: z.string().min(1).max(64).optional(),
      cloudWorkbenchId: z.string().min(1).max(128).optional(),
      providerPluginId: z.string().min(1).max(128).optional(),
      name: z.string().min(1).max(200),
      description: z.string().max(1_000).optional(),
      icon: z.string().max(64).optional(),
      permission: z.enum(['owner', 'allow_fork', 'view_only']).optional(),
      access: z.enum(['full_source', 'data_and_api_only']).optional(),
      datasets: z.array(z.string().min(1).max(128)).max(32).optional(),
      fileList: z.array(z.string().min(1).max(256)).max(200).optional(),
      fileStats: z
        .record(
          z.string().min(1).max(256),
          z
            .object({
              lines: z.number().int().min(0),
              chars: z.number().int().min(0),
            })
            .strict(),
        )
        .optional(),
      agentsMd: z.string().max(12_000).optional(),
      managedCollections: z
        .array(
          z
            .object({
              key: z.string().min(1).max(200),
              displayName: z.string().max(200).optional(),
              readOnly: z.boolean().optional(),
              fields: z
                .array(
                  z
                    .object({
                      name: z.string().min(1).max(128),
                      type: z.string().min(1).max(64),
                    })
                    .strict(),
                )
                .max(64)
                .optional(),
            })
            .strict(),
        )
        .max(40)
        .optional(),
      cloudFunctions: z
        .array(
          z
            .object({
              key: z.string().min(1).max(200),
              name: z.string().max(200).optional(),
              description: z.string().max(500).optional(),
              endpoints: z.array(z.string().max(200)).max(24).optional(),
            })
            .strict(),
        )
        .max(40)
        .optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('resource'),
      refId: z.string().min(1).max(1_024),
      sourceKey: z.string().min(1).max(256),
      providerPluginId: z.string().min(1).max(128),
      providerName: z.string().max(200).optional(),
      tabLabel: z.string().max(80).optional(),
      itemId: z.string().min(1).max(1_024),
      label: z.string().min(1).max(240),
      subtitle: z.string().max(512).optional(),
      description: z.string().max(1_000).optional(),
      uri: z.string().max(2_048).optional(),
      mimeType: z.string().max(120).optional(),
      content: z.string().max(24_000).optional(),
      truncated: z.boolean().optional(),
    })
    .strict(),
]);
