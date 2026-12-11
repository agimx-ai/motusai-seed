import { describe, expect, it } from 'vitest';
import { basePackageIdOf, formatOrgPluginInstanceId, parseOrgPluginInstanceId } from './plugin-instance';

describe('plugin-instance helpers', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';

  it('formats and parses organization-scoped plugin instance IDs', () => {
    const instanceId = formatOrgPluginInstanceId('com.motusai.seed.edge', orgId.toUpperCase());
    expect(instanceId).toBe(`com.motusai.seed.edge.org-${orgId}`);
    expect(parseOrgPluginInstanceId(instanceId)).toEqual({
      packageId: 'com.motusai.seed.edge',
      organizationId: orgId,
    });
    expect(basePackageIdOf(instanceId)).toBe('com.motusai.seed.edge');
  });

  it('avoids double-suffixing when formatting an already scoped instance ID', () => {
    const first = formatOrgPluginInstanceId('com.motusai.seed.edge', orgId);
    const secondOrg = '22222222-2222-4222-8222-222222222222';
    expect(formatOrgPluginInstanceId(first, secondOrg)).toBe(`com.motusai.seed.edge.org-${secondOrg}`);
  });

  it('returns null for bare plugin IDs or non-UUID org suffixes', () => {
    expect(parseOrgPluginInstanceId('com.motusai.seed.edge')).toBeNull();
    expect(parseOrgPluginInstanceId('com.motusai.seed.edge.org-not-a-uuid')).toBeNull();
    expect(basePackageIdOf('com.motusai.seed.edge')).toBe('com.motusai.seed.edge');
    expect(basePackageIdOf('com.motusai.seed.edge.org-not-a-uuid')).toBe('com.motusai.seed.edge.org-not-a-uuid');
  });
});
