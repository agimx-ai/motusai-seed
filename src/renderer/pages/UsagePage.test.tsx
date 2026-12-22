// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedInstalledPlugin, TerminalUserProfile, UsageRecordPage, UsageSummary } from '../../shared/contracts';
import { SeedI18nProvider } from '../i18n';
import { UsagePage } from './UsagePage';

const USER: TerminalUserProfile = {
  id: 'u-1',
  displayName: 'Yeuolir',
  username: 'yeuolir',
};

const PLUGINS: SeedInstalledPlugin[] = [
  {
    id: 'builtin.agent',
    visibility: 'public',
    name: { en_US: 'Agent Runtime', zh_Hans: '智能体助手' },
    description: { en_US: 'Built-in agent', zh_Hans: '内置智能体' },
    labels: [],
    version: '1.0.0',
    publisher: 'MotusAI',
    manifestDigest: '0'.repeat(64),
    capabilities: [],
    permissions: [],
    publisherType: 'official',
    enabled: true,
    status: 'ready',
    installedAt: '2026-12-01T00:00:00.000Z',
    source: 'installed',
  },
];

describe('UsagePage', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders Cloud breakdown, filterable ledger, and pagination alongside local plugin counts', async () => {
    const summary: UsageSummary = {
      retentionDays: 365,
      source: 'cloud',
      days: [{ date: new Date().toISOString().slice(0, 10), creditsCharged: 18.5, paidCallCount: 3 }],
      byProduct: [
        {
          billingProductId: 'model.generate',
          callCount: 2,
          creditsCharged: 15,
          promptTokens: 2000,
          completionTokens: 500,
        },
        {
          billingProductId: 'web.search',
          callCount: 1,
          creditsCharged: 3.5,
          promptTokens: 0,
          completionTokens: 0,
        },
      ],
      byModel: [
        {
          modelId: 'openai/gpt-5',
          billingProductId: 'model.generate',
          callCount: 2,
          creditsCharged: 15,
          promptTokens: 2000,
          completionTokens: 500,
          cachedTokens: 400,
        },
      ],
      totals: {
        creditsCharged: 18.5,
        paidCallCount: 3,
        promptTokens: 2000,
        completionTokens: 500,
        cachedTokens: 400,
        reasoningTokens: 0,
      },
      plugins: [
        {
          pluginId: 'com.motusai.seed.edge',
          nameZhHans: 'MotusAI Seed Edge',
          nameEnUs: 'MotusAI Seed Edge',
          callCount: 5512,
          creditsCharged: 0,
        },
      ],
    };

    const queryUsageRecords = vi.fn(async (input?: { product?: string; modelId?: string; cursor?: string }) => {
      if (input?.cursor === '20') {
        return {
          items: [
            {
              id: 'call-page-2',
              createdAt: '2026-12-02T10:00:00.000Z',
              billingProductId: 'model.generate',
              pluginId: 'builtin.agent',
              capabilityId: 'hosted_models',
              method: 'complete',
              modelId: 'openai/gpt-5',
              chargedAmount: 5,
              promptTokens: 800,
              completionTokens: 200,
              reasoningTokens: 0,
              cachedTokens: 0,
              durationMs: 900,
            },
          ],
          nextCursor: null,
        } satisfies UsageRecordPage;
      }
      if (input?.product === 'web.search') {
        return {
          items: [
            {
              id: 'call-search-1',
              createdAt: '2026-12-03T11:00:00.000Z',
              billingProductId: 'web.search',
              pluginId: 'com.motusai.seed.web-search',
              capabilityId: 'web_search',
              method: 'search',
              modelId: null,
              chargedAmount: 3.5,
              promptTokens: null,
              completionTokens: null,
              reasoningTokens: null,
              cachedTokens: null,
              durationMs: 420,
            },
          ],
          nextCursor: null,
        } satisfies UsageRecordPage;
      }
      return {
        items: [
          {
            id: 'call-1',
            createdAt: '2026-12-03T12:00:00.000Z',
            billingProductId: 'model.generate',
            pluginId: 'builtin.agent',
            capabilityId: 'hosted_models',
            method: 'complete',
            modelId: 'openai/gpt-5',
            chargedAmount: 10,
            promptTokens: 1200,
            completionTokens: 300,
            reasoningTokens: 0,
            cachedTokens: 400,
            durationMs: 1250,
          },
        ],
        nextCursor: '20',
      } satisfies UsageRecordPage;
    });

    Object.assign(window, {
      motusSeed: {
        snapshot: vi.fn(async () => ({ languagePreference: 'zh-CN', locale: 'zh-CN' })),
        subscribe: vi.fn(() => () => {}),
        setLanguagePreference: vi.fn(async () => undefined),
        readProfile: vi.fn(async () => USER),
        queryUsage: vi.fn(async () => summary),
        queryUsageRecords,
      },
    });

    render(
      <SeedI18nProvider>
        <UsagePage plugins={PLUGINS} user={USER} />
      </SeedI18nProvider>,
    );

    expect(await screen.findByText('扣费明细')).toBeTruthy();
    expect(screen.queryByText('扣费构成')).toBeNull();
    expect(screen.getByText('openai/gpt-5')).toBeTruthy();
    expect(screen.getByText('-10 积分')).toBeTruthy();
    expect(screen.getByText(/云端账单实时同步/)).toBeTruthy();

    // Load page 2
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
    expect(await screen.findByText('-5 积分')).toBeTruthy();

    // Filter by web.search pill
    fireEvent.click(screen.getByRole('button', { name: '网络搜索' }));
    await waitFor(() => expect(queryUsageRecords).toHaveBeenCalledWith(expect.objectContaining({ product: 'web.search' })));
    expect(await screen.findByText('-3.5 积分')).toBeTruthy();
  });

  it('gracefully falls back to local summary when Cloud charge history is unavailable', async () => {
    Object.assign(window, {
      motusSeed: {
        snapshot: vi.fn(async () => ({ languagePreference: 'zh-CN', locale: 'zh-CN' })),
        subscribe: vi.fn(() => () => {}),
        setLanguagePreference: vi.fn(async () => undefined),
        readProfile: vi.fn(async () => USER),
        queryUsage: vi.fn(async () => ({
          retentionDays: 365,
          source: 'local',
          days: [],
          plugins: [],
        })),
        queryUsageRecords: vi.fn(async () => ({
          items: [],
          nextCursor: null,
          unavailable: true,
        })),
      },
    });

    render(
      <SeedI18nProvider>
        <UsagePage plugins={PLUGINS} user={USER} />
      </SeedI18nProvider>,
    );

    expect(await screen.findByText(/当前仅显示本机记录/)).toBeTruthy();
    expect(screen.getByText(/云端账单明细暂不可用/)).toBeTruthy();
  });

  it('renders Edge organization usage in CNY money and tokens without credits unit', async () => {
    const summary: UsageSummary = {
      retentionDays: 365,
      source: 'edge',
      billingUnit: 'cny',
      currency: 'CNY',
      organizationName: 'Agimx',
      days: [{ date: new Date().toISOString().slice(0, 10), creditsCharged: 1.23, paidCallCount: 4 }],
      byProduct: [
        {
          billingProductId: 'model.generate',
          callCount: 4,
          creditsCharged: 1.23,
          promptTokens: 12000,
          completionTokens: 3000,
        },
      ],
      byModel: [
        {
          modelId: 'DeepSeek-V3',
          billingProductId: 'model.generate',
          callCount: 4,
          creditsCharged: 1.23,
          promptTokens: 12000,
          completionTokens: 3000,
          cachedTokens: 2000,
        },
      ],
      totals: {
        creditsCharged: 1.23,
        paidCallCount: 4,
        promptTokens: 12000,
        completionTokens: 3000,
        cachedTokens: 2000,
        reasoningTokens: 0,
      },
      plugins: [],
    };

    Object.assign(window, {
      motusSeed: {
        snapshot: vi.fn(async () => ({ languagePreference: 'zh-CN', locale: 'zh-CN' })),
        subscribe: vi.fn(() => () => {}),
        setLanguagePreference: vi.fn(async () => undefined),
        readProfile: vi.fn(async () => USER),
        queryUsage: vi.fn(async () => summary),
        queryUsageRecords: vi.fn(async () => ({
          items: [
            {
              id: 'edge-rec-1',
              createdAt: '2026-12-03T12:00:00.000Z',
              billingProductId: 'model.generate',
              pluginId: 'DeepSeek',
              capabilityId: 'model.generate',
              method: 'chat.completions',
              modelId: 'DeepSeek-V3',
              providerName: 'DeepSeek',
              billingUnit: 'cny',
              chargedAmount: 0.0085,
              promptTokens: 2000,
              completionTokens: 500,
              reasoningTokens: 0,
              cachedTokens: 1000,
              durationMs: 1100,
            },
          ],
          nextCursor: null,
        } satisfies UsageRecordPage)),
      },
    });

    render(
      <SeedI18nProvider>
        <UsagePage plugins={PLUGINS} user={USER} />
      </SeedI18nProvider>,
    );

    expect(await screen.findByText('消费明细')).toBeTruthy();
    expect(screen.queryByText('费用构成')).toBeNull();
    expect(screen.getByText('¥0.0085')).toBeTruthy();
    expect(screen.getAllByText('¥1.23').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/组织 Agimx Edge 实时同步/)).toBeTruthy();
    expect(screen.getByText(/1.5万 Token/)).toBeTruthy();
    expect(screen.queryByText(/积分/)).toBeNull();
  });
});
