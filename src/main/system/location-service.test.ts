import { describe, expect, it, vi } from 'vitest';
import { formatAdministrativeAddress, SystemLocationService } from './location-service';

describe('formatAdministrativeAddress', () => {
  it('deduplicates direct-controlled Chinese municipalities without duplicating city name', () => {
    expect(
      formatAdministrativeAddress(
        { country: '中国', region: '北京市', city: '北京市', district: '海淀区' },
        'zh-CN',
      ),
    ).toBe('中国北京市海淀区');

    expect(
      formatAdministrativeAddress(
        { country: '中国', region: '广东省', city: '深圳市', district: '南山区' },
        'zh-CN',
      ),
    ).toBe('中国广东省深圳市南山区');
  });

  it('formats English administrative address from district up to country', () => {
    expect(
      formatAdministrativeAddress(
        { country: 'China', region: 'Guangdong', city: 'Shenzhen', district: 'Nanshan' },
        'en-US',
      ),
    ).toBe('Nanshan, Shenzhen, Guangdong, China');
  });
});

describe('SystemLocationService', () => {
  it('returns city-level macOS CoreLocation result without exposing coordinates and caches within TTL', async () => {
    let clock = 1_700_000_000_000;
    const getCurrentLocation = vi.fn(async () => ({
      status: 'ok',
      country: '中国',
      country_code: 'CN',
      region: '广东省',
      city: '深圳市',
      district: '南山区',
    }));

    const service = new SystemLocationService({
      platform: 'darwin',
      now: () => clock,
      timeZone: () => 'Asia/Shanghai',
      cacheTtlMs: 600_000,
      loadMacAddon: () => ({ getCurrentLocation }),
    });

    const first = await service.getCurrentLocation({ locale: 'zh-CN' });
    expect(first).toEqual({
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
      retrieved_at: new Date(clock).toISOString(),
    });
    expect('latitude' in first).toBe(false);
    expect('longitude' in first).toBe(false);

    clock += 60_000;
    const second = await service.getCurrentLocation({ locale: 'zh-CN' });
    expect(second.cached).toBe(true);
    expect(second.city).toBe('深圳市');
    expect(getCurrentLocation).toHaveBeenCalledTimes(1);

    // Clearing cache on system resume forces fresh resolution.
    service.clearCache();
    clock += 60_000;
    const third = await service.getCurrentLocation({ locale: 'zh-CN' });
    expect(third.cached).toBe(false);
    expect(getCurrentLocation).toHaveBeenCalledTimes(2);
  });

  it('never caches permission_denied so granting permission later works immediately', async () => {
    const getCurrentLocation = vi
      .fn()
      .mockResolvedValueOnce({ status: 'permission_denied', error_message: 'denied' })
      .mockResolvedValueOnce({
        status: 'ok',
        country: '中国',
        country_code: 'CN',
        region: '上海市',
        city: '上海市',
        district: '浦东新区',
      });

    const service = new SystemLocationService({
      platform: 'darwin',
      timeZone: () => 'Asia/Shanghai',
      loadMacAddon: () => ({ getCurrentLocation }),
    });

    const denied = await service.getCurrentLocation({ locale: 'zh-CN' });
    expect(denied.status).toBe('permission_denied');
    expect(denied.message).toContain('定位服务');

    const granted = await service.getCurrentLocation({ locale: 'zh-CN' });
    expect(granted.status).toBe('ok');
    expect(granted.formatted_address).toBe('中国上海市浦东新区');
    expect(getCurrentLocation).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent calls for the same locale', async () => {
    let resolveNative!: (value: Record<string, string>) => void;
    const getCurrentLocation = vi.fn(
      () =>
        new Promise<Record<string, string>>((resolve) => {
          resolveNative = resolve;
        }),
    );

    const service = new SystemLocationService({
      platform: 'darwin',
      timeZone: () => 'Asia/Shanghai',
      loadMacAddon: () => ({ getCurrentLocation }),
    });

    const p1 = service.getCurrentLocation({ locale: 'zh-CN' });
    const p2 = service.getCurrentLocation({ locale: 'zh-CN' });
    expect(getCurrentLocation).toHaveBeenCalledTimes(1);

    resolveNative({
      status: 'ok',
      country: '中国',
      country_code: 'CN',
      region: '浙江省',
      city: '杭州市',
      district: '西湖区',
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.city).toBe('杭州市');
    expect(r2.city).toBe('杭州市');
  });

  it('resolves Windows geolocation via coarse reverse geocode without returning coordinates', async () => {
    const reverseGeocode = vi.fn(async () => ({
      country: '中国',
      country_code: 'CN',
      region: '江苏省',
      city: '苏州市',
      district: '工业园区',
    }));

    const service = new SystemLocationService({
      platform: 'win32',
      timeZone: () => 'Asia/Shanghai',
      queryWindowsRaw: async () => ({
        status: 'ok',
        latitude: 31.318945,
        longitude: 120.712345,
      }),
      reverseGeocode,
    });

    const result = await service.getCurrentLocation({ locale: 'zh-CN' });
    expect(result.status).toBe('ok');
    expect(result.source).toBe('windows_geolocation');
    expect(result.city).toBe('苏州市');
    expect(result.district).toBe('工业园区');
    expect(result.formatted_address).toBe('中国江苏省苏州市工业园区');
    expect('latitude' in result).toBe(false);
    expect('longitude' in result).toBe(false);
    expect(reverseGeocode).toHaveBeenCalledWith(31.318945, 120.712345, 'zh-CN');
  });

  it('maps Windows permission denial cleanly without calling reverse geocode', async () => {
    const reverseGeocode = vi.fn();
    const service = new SystemLocationService({
      platform: 'win32',
      timeZone: () => 'Asia/Shanghai',
      queryWindowsRaw: async () => ({
        status: 'permission_denied',
        error_message: 'Windows location access denied.',
      }),
      reverseGeocode,
    });

    const result = await service.getCurrentLocation({ locale: 'zh-CN' });
    expect(result.status).toBe('permission_denied');
    expect(result.source).toBe('windows_geolocation');
    expect(result.message).toContain('设置 > 隐私和安全性 > 位置');
    expect(reverseGeocode).not.toHaveBeenCalled();
  });

  it('gracefully returns unavailable on Linux', async () => {
    const service = new SystemLocationService({
      platform: 'linux',
      timeZone: () => 'Asia/Shanghai',
    });

    const result = await service.getCurrentLocation({ locale: 'zh-CN' });
    expect(result.status).toBe('unavailable');
    expect(result.source).toBe('none');
    expect(result.time_zone).toBe('Asia/Shanghai');
    expect(result.accuracy_level).toBe('unknown');
  });
});
