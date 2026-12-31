import { describe, expect, it } from 'vitest';
import { createCurrentLocationTool, currentLocationToolName } from './current-location.mjs';

describe('createCurrentLocationTool', () => {
  it('returns city-level location payload from the host resolver', async () => {
    const tool = createCurrentLocationTool({
      resolveLocation: async () => ({
        status: 'ok',
        source: 'macos_core_location',
        country: '中国',
        country_code: 'CN',
        region: '广东省',
        city: '深圳市',
        district: '南山区',
        formatted_address: '中国广东省深圳市南山区',
        time_zone: 'Asia/Shanghai',
        accuracy_level: 'city',
        cached: false,
        retrieved_at: '2026-12-31T07:20:00.000Z',
      }),
    });

    expect(tool.name).toBe(currentLocationToolName);
    const response = await tool.execute('call-loc-1', {}, undefined, undefined, {} as never);
    expect(response.details).toMatchObject({
      status: 'ok',
      source: 'macos_core_location',
      city: '深圳市',
      district: '南山区',
      accuracy_level: 'city',
    });
    const textBlock = response.content[0];
    expect(textBlock?.type).toBe('text');
    const parsed = JSON.parse(textBlock?.type === 'text' ? textBlock.text : '{}');
    expect(parsed.city).toBe('深圳市');
    expect(parsed.latitude).toBeUndefined();
    expect(parsed.longitude).toBeUndefined();
  });

  it('gracefully falls back to unavailable when resolver throws or is omitted', async () => {
    const omitted = createCurrentLocationTool({ timeZone: () => 'Asia/Shanghai' });
    const r1 = await omitted.execute('call-loc-2', {}, undefined, undefined, {} as never);
    expect(r1.details).toMatchObject({
      status: 'unavailable',
      source: 'none',
      time_zone: 'Asia/Shanghai',
      accuracy_level: 'unknown',
    });

    const failing = createCurrentLocationTool({
      timeZone: () => 'Asia/Shanghai',
      resolveLocation: async () => {
        throw new Error('bridge disconnected');
      },
    });
    const r2 = await failing.execute('call-loc-3', {}, undefined, undefined, {} as never);
    expect(r2.details).toMatchObject({
      status: 'unavailable',
      source: 'none',
      time_zone: 'Asia/Shanghai',
    });
    expect((r2.details as { message?: string }).message).toContain('bridge disconnected');
  });
});
