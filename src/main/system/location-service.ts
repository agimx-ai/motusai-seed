import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app, net } from 'electron';
import type { SystemLocationResult, SystemLocationStatus } from '../../shared/location';

const execFileAsync = promisify(execFile);

export type NativeMacLocationPayload = {
  status?: string;
  country?: string;
  country_code?: string;
  region?: string;
  city?: string;
  district?: string;
  authorization_status?: string;
  error_message?: string;
};

export type NativeMacLocationAddon = {
  getCurrentLocation(options?: {
    locale?: string;
    timeoutMs?: number;
    authorizationTimeoutMs?: number;
  }): Promise<NativeMacLocationPayload>;
};

export type WindowsRawGeolocationPayload = {
  status?: string;
  latitude?: number;
  longitude?: number;
  country?: string;
  country_code?: string;
  region?: string;
  city?: string;
  district?: string;
  error_message?: string;
};

export type ReverseGeocodeOutput = {
  country?: string;
  country_code?: string;
  region?: string;
  city?: string;
  district?: string;
};

export type SystemLocationServiceOptions = {
  platform?: NodeJS.Platform;
  cacheTtlMs?: number;
  now?: () => number;
  timeZone?: () => string;
  loadMacAddon?: () => NativeMacLocationAddon | null;
  queryWindowsRaw?: () => Promise<WindowsRawGeolocationPayload>;
  reverseGeocode?: (latitude: number, longitude: number, locale: string) => Promise<ReverseGeocodeOutput | null>;
};

const DEFAULT_CACHE_TTL_MS = 10 * 60_000;

const WINDOWS_GEOLOCATION_PS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq \'AsTask\' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq \'IAsyncOperation`1\' })[0]',
  'function Await-WinRT($op, $resultType) { $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op)); $task.Wait() | Out-Null; return $task.Result }',
  '$null = [Windows.Devices.Geolocation.Geolocator, Windows.Devices.Geolocation, ContentType = WindowsRuntime]',
  '$null = [Windows.Devices.Geolocation.GeolocationAccessStatus, Windows.Devices.Geolocation, ContentType = WindowsRuntime]',
  '$null = [Windows.Devices.Geolocation.Geoposition, Windows.Devices.Geolocation, ContentType = WindowsRuntime]',
  '$null = [Windows.Devices.Geolocation.PositionAccuracy, Windows.Devices.Geolocation, ContentType = WindowsRuntime]',
  'try {',
  '  $access = Await-WinRT ([Windows.Devices.Geolocation.Geolocator]::RequestAccessAsync()) ([Windows.Devices.Geolocation.GeolocationAccessStatus])',
  "  if ($access.ToString() -eq 'Denied') {",
  "    @{ status = 'permission_denied'; error_message = 'Windows location access denied.' } | ConvertTo-Json -Compress",
  '    exit 0',
  '  }',
  '  $locator = [Windows.Devices.Geolocation.Geolocator]::new()',
  '  $locator.DesiredAccuracy = [Windows.Devices.Geolocation.PositionAccuracy]::Default',
  '  $locator.DesiredAccuracyInMeters = [uint32]1000',
  '  $pos = Await-WinRT ($locator.GetGeopositionAsync([TimeSpan]::FromMinutes(5), [TimeSpan]::FromSeconds(12))) ([Windows.Devices.Geolocation.Geoposition])',
  '  $pt = $pos.Coordinate.Point.Position',
  '  $civic = $pos.CivicAddress',
  '  @{',
  "    status = 'ok'",
  '    latitude = [double]$pt.Latitude',
  '    longitude = [double]$pt.Longitude',
  "    country = if ($civic -and $civic.Country) { [string]$civic.Country } else { '' }",
  "    region = if ($civic -and $civic.State) { [string]$civic.State } else { '' }",
  "    city = if ($civic -and $civic.City) { [string]$civic.City } else { '' }",
  '  } | ConvertTo-Json -Compress',
  '} catch {',
  '  $msg = $_.Exception.Message',
  "  $inner = if ($_.Exception.InnerException) { $_.Exception.InnerException.Message } else { '' }",
  '  $combined = "$msg $inner".Trim()',
  "  $st = if ($combined -match '0x80070005|Access is denied|UnauthorizedAccess') { 'permission_denied' } elseif ($combined -match 'disabled|Location services') { 'service_disabled' } elseif ($combined -match 'timeout|timed out') { 'timeout' } else { 'unavailable' }",
  '  @{ status = $st; error_message = $combined } | ConvertTo-Json -Compress',
  '}',
].join('\n');

function cleanString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeLocale(locale?: string): string {
  const cleaned = cleanString(locale);
  if (!cleaned) return 'zh-CN';
  const normalized = cleaned.replace(/_/g, '-');
  if (/^zh(?:-hans|-cn|-sg)?$/i.test(normalized)) return 'zh-CN';
  if (/^zh(?:-hant|-tw|-hk|-mo)$/i.test(normalized)) return 'zh-TW';
  return normalized;
}

function isChineseLocale(locale: string): boolean {
  return locale.toLowerCase().startsWith('zh');
}

function toBigDataCloudLanguage(locale: string): string {
  const lower = locale.toLowerCase();
  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) return 'zh-hant';
  if (lower.startsWith('zh')) return 'zh';
  return lower.split('-')[0] || 'en';
}

function normalizeStatus(value: unknown): SystemLocationStatus {
  switch (value) {
    case 'ok':
    case 'permission_denied':
    case 'service_disabled':
    case 'unavailable':
    case 'timeout':
      return value;
    default:
      return 'unavailable';
  }
}

export function formatAdministrativeAddress(
  parts: {
    country?: string;
    region?: string;
    city?: string;
    district?: string;
  },
  locale: string,
): string | undefined {
  const country = cleanString(parts.country);
  const region = cleanString(parts.region);
  const city = cleanString(parts.city);
  const district = cleanString(parts.district);

  const ordered = isChineseLocale(locale)
    ? [country, region, city, district]
    : [district, city, region, country];

  const deduped: string[] = [];
  for (const item of ordered) {
    if (!item) continue;
    if (deduped.some((existing) => existing.toLowerCase() === item.toLowerCase())) continue;
    deduped.push(item);
  }
  if (deduped.length === 0) return undefined;
  return isChineseLocale(locale) ? deduped.join('') : deduped.join(', ');
}

function defaultTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function localizedStatusMessage(
  platform: NodeJS.Platform,
  status: Exclude<SystemLocationStatus, 'ok'>,
  locale: string,
  detail?: string,
): string {
  const zh = isChineseLocale(locale);
  if (platform === 'darwin') {
    if (status === 'permission_denied') {
      return zh
        ? '未获得系统定位权限。请在“系统设置 > 隐私与安全性 > 定位服务”中允许 MotusAI 小黑使用位置，或直接告知所在城市。'
        : 'Location permission was denied. Allow MotusAI Seed in System Settings > Privacy & Security > Location Services, or tell the assistant your city.';
    }
    if (status === 'service_disabled') {
      return zh
        ? '系统定位服务未开启。请在“系统设置 > 隐私与安全性 > 定位服务”中开启，或直接告知所在城市。'
        : 'System Location Services are disabled. Enable them in System Settings > Privacy & Security > Location Services, or tell the assistant your city.';
    }
    if (status === 'timeout') {
      return zh
        ? '获取当前位置超时（可能尚未完成定位授权或网络定位较慢）。请重试或直接告知所在城市。'
        : 'Timed out while waiting for macOS location resolution. Please retry or tell the assistant your city.';
    }
    return zh
      ? `当前无法通过系统定位获取所在城市${detail ? `（${detail}）` : ''}。请结合已有记忆或向用户确认城市。`
      : `Unable to determine current city via macOS CoreLocation${detail ? ` (${detail})` : ''}.`;
  }
  if (platform === 'win32') {
    if (status === 'permission_denied') {
      return zh
        ? '未获得 Windows 定位权限。请在“设置 > 隐私和安全性 > 位置”中开启位置服务并允许桌面应用访问位置，或直接告知所在城市。'
        : 'Windows location access was denied. Allow desktop apps in Settings > Privacy & security > Location, or tell the assistant your city.';
    }
    if (status === 'service_disabled') {
      return zh
        ? 'Windows 定位服务未开启。请在“设置 > 隐私和安全性 > 位置”中开启位置服务，或直接告知所在城市。'
        : 'Windows Location Services are disabled. Enable them in Settings > Privacy & security > Location, or tell the assistant your city.';
    }
    if (status === 'timeout') {
      return zh
        ? '获取 Windows 当前位置超时。请重试或直接告知所在城市。'
        : 'Timed out while waiting for Windows geolocation.';
    }
    return zh
      ? `当前无法通过 Windows 定位服务获取所在城市${detail ? `（${detail}）` : ''}。请结合已有记忆或向用户确认城市。`
      : `Unable to determine current city via Windows Geolocation${detail ? ` (${detail})` : ''}.`;
  }
  return zh
    ? '当前系统未启用原生桌面定位服务，请结合已有记忆中的常驻城市或向用户确认所在城市。'
    : 'Native desktop geolocation is unavailable on this platform. Check saved memories or ask the user for their city.';
}

function resolveDefaultMacAddonPath(): string | null {
  const candidates: string[] = [];
  try {
    if (app?.isPackaged && typeof process.resourcesPath === 'string') {
      candidates.push(join(process.resourcesPath, 'native', 'seed-location.node'));
    }
  } catch {
    // Electron app may not be initialized in unit tests.
  }
  candidates.push(join(__dirname, '../../../native/macos/seed-location.node'));
  candidates.push(join(process.cwd(), 'dist', 'native', 'macos', 'seed-location.node'));

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function loadDefaultMacAddon(): NativeMacLocationAddon | null {
  const addonPath = resolveDefaultMacAddonPath();
  if (!addonPath) return null;
  const req = createRequire(__filename);
  const loaded = req(addonPath) as Partial<NativeMacLocationAddon> | null;
  if (!loaded || typeof loaded.getCurrentLocation !== 'function') return null;
  return loaded as NativeMacLocationAddon;
}

async function queryDefaultWindowsRaw(): Promise<WindowsRawGeolocationPayload> {
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_GEOLOCATION_PS_SCRIPT],
    {
      timeout: 20_000,
      maxBuffer: 256 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    },
  );
  const line = stdout
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .pop();
  if (!line) {
    return { status: 'unavailable', error_message: 'Windows geolocation returned empty output.' };
  }
  return JSON.parse(line) as WindowsRawGeolocationPayload;
}

async function defaultReverseGeocodeCoarse(
  latitude: number,
  longitude: number,
  locale: string,
): Promise<ReverseGeocodeOutput | null> {
  // Round to 2 decimal places (~1.1 km city grid) so exact street-level coordinates never leave the device.
  const coarseLat = Math.round(latitude * 100) / 100;
  const coarseLng = Math.round(longitude * 100) / 100;
  const lang = toBigDataCloudLanguage(locale);
  const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(String(coarseLat))}&longitude=${encodeURIComponent(String(coarseLng))}&localityLanguage=${encodeURIComponent(lang)}`;

  const fetchImpl = typeof net?.fetch === 'function' ? net.fetch.bind(net) : fetch;
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return null;
  const data = (await response.json()) as Record<string, unknown>;
  const country = cleanString(data.countryName);
  const countryCode = cleanString(data.countryCode);
  const region = cleanString(data.principalSubdivision);
  const city = cleanString(data.city) ?? cleanString(data.locality) ?? region;
  const rawLocality = cleanString(data.locality);
  const district =
    rawLocality && city && rawLocality.toLowerCase() !== city.toLowerCase() ? rawLocality : undefined;

  if (!country && !region && !city) return null;
  return {
    ...(country ? { country } : {}),
    ...(countryCode ? { country_code: countryCode } : {}),
    ...(region ? { region } : {}),
    ...(city ? { city } : {}),
    ...(district ? { district } : {}),
  };
}

export class SystemLocationService {
  private readonly platform: NodeJS.Platform;
  private readonly cacheTtlMs: number;
  private readonly now: () => number;
  private readonly timeZone: () => string;
  private readonly loadMacAddon: () => NativeMacLocationAddon | null;
  private readonly queryWindowsRaw: () => Promise<WindowsRawGeolocationPayload>;
  private readonly reverseGeocode: (
    latitude: number,
    longitude: number,
    locale: string,
  ) => Promise<ReverseGeocodeOutput | null>;

  private cachedAddon: NativeMacLocationAddon | null | undefined;
  private readonly cache = new Map<string, { expiresAt: number; result: SystemLocationResult }>();
  private readonly inFlight = new Map<string, Promise<SystemLocationResult>>();

  constructor(options: SystemLocationServiceOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
    this.timeZone = options.timeZone ?? defaultTimeZone;
    this.loadMacAddon = options.loadMacAddon ?? loadDefaultMacAddon;
    this.queryWindowsRaw = options.queryWindowsRaw ?? queryDefaultWindowsRaw;
    this.reverseGeocode = options.reverseGeocode ?? defaultReverseGeocodeCoarse;
  }

  clearCache(): void {
    this.cache.clear();
  }

  async getCurrentLocation(options?: { locale?: string; forceRefresh?: boolean }): Promise<SystemLocationResult> {
    const locale = normalizeLocale(options?.locale);
    const forceRefresh = options?.forceRefresh === true;

    if (!forceRefresh) {
      const hit = this.cache.get(locale);
      if (hit && hit.expiresAt > this.now()) {
        return { ...hit.result, cached: true };
      }
    }

    const existing = this.inFlight.get(locale);
    if (existing) {
      return await existing;
    }

    const task = this.resolveFresh(locale).finally(() => {
      if (this.inFlight.get(locale) === task) {
        this.inFlight.delete(locale);
      }
    });
    this.inFlight.set(locale, task);
    return await task;
  }

  private async resolveFresh(locale: string): Promise<SystemLocationResult> {
    const retrievedAt = new Date(this.now()).toISOString();
    const tz = this.timeZone();

    if (this.platform === 'darwin') {
      return await this.resolveMacos(locale, tz, retrievedAt);
    }
    if (this.platform === 'win32') {
      return await this.resolveWindows(locale, tz, retrievedAt);
    }
    return {
      status: 'unavailable',
      source: 'none',
      time_zone: tz,
      accuracy_level: 'unknown',
      retrieved_at: retrievedAt,
      message: localizedStatusMessage(this.platform, 'unavailable', locale),
    };
  }

  private getMacAddon(): NativeMacLocationAddon | null {
    if (this.cachedAddon !== undefined) return this.cachedAddon;
    try {
      this.cachedAddon = this.loadMacAddon();
    } catch {
      this.cachedAddon = null;
    }
    return this.cachedAddon;
  }

  private async resolveMacos(locale: string, timeZone: string, retrievedAt: string): Promise<SystemLocationResult> {
    const addon = this.getMacAddon();
    if (!addon) {
      return {
        status: 'unavailable',
        source: 'macos_core_location',
        time_zone: timeZone,
        accuracy_level: 'unknown',
        retrieved_at: retrievedAt,
        message: localizedStatusMessage('darwin', 'unavailable', locale, 'native location module missing'),
      };
    }

    let raw: NativeMacLocationPayload;
    try {
      raw = await addon.getCurrentLocation({
        locale,
        timeoutMs: 15_000,
        authorizationTimeoutMs: 45_000,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        status: 'unavailable',
        source: 'macos_core_location',
        time_zone: timeZone,
        accuracy_level: 'unknown',
        retrieved_at: retrievedAt,
        message: localizedStatusMessage('darwin', 'unavailable', locale, detail),
      };
    }

    const status = normalizeStatus(raw?.status);
    if (status !== 'ok') {
      return {
        status,
        source: 'macos_core_location',
        time_zone: timeZone,
        accuracy_level: 'unknown',
        retrieved_at: retrievedAt,
        message: localizedStatusMessage('darwin', status, locale, cleanString(raw?.error_message)),
      };
    }

    const country = cleanString(raw.country);
    const countryCode = cleanString(raw.country_code);
    const region = cleanString(raw.region);
    const city = cleanString(raw.city) ?? region;
    const rawDistrict = cleanString(raw.district);
    const district =
      rawDistrict && city && rawDistrict.toLowerCase() !== city.toLowerCase() ? rawDistrict : undefined;

    if (!country && !region && !city) {
      return {
        status: 'unavailable',
        source: 'macos_core_location',
        time_zone: timeZone,
        accuracy_level: 'unknown',
        retrieved_at: retrievedAt,
        message: localizedStatusMessage('darwin', 'unavailable', locale),
      };
    }

    const formatted = formatAdministrativeAddress({ country, region, city, district }, locale);
    const result: SystemLocationResult = {
      status: 'ok',
      source: 'macos_core_location',
      ...(country ? { country } : {}),
      ...(countryCode ? { country_code: countryCode } : {}),
      ...(region ? { region } : {}),
      ...(city ? { city } : {}),
      ...(district ? { district } : {}),
      ...(formatted ? { formatted_address: formatted } : {}),
      time_zone: timeZone,
      accuracy_level: 'city',
      cached: false,
      retrieved_at: retrievedAt,
    };

    this.cache.set(locale, { expiresAt: this.now() + this.cacheTtlMs, result });
    return result;
  }

  private async resolveWindows(locale: string, timeZone: string, retrievedAt: string): Promise<SystemLocationResult> {
    let raw: WindowsRawGeolocationPayload;
    try {
      raw = await this.queryWindowsRaw();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const isTimeout = /timed out|ETIMEDOUT/i.test(detail);
      const status: Exclude<SystemLocationStatus, 'ok'> = isTimeout ? 'timeout' : 'unavailable';
      return {
        status,
        source: 'windows_geolocation',
        time_zone: timeZone,
        accuracy_level: 'unknown',
        retrieved_at: retrievedAt,
        message: localizedStatusMessage('win32', status, locale, detail),
      };
    }

    const status = normalizeStatus(raw?.status);
    if (status !== 'ok') {
      return {
        status,
        source: 'windows_geolocation',
        time_zone: timeZone,
        accuracy_level: 'unknown',
        retrieved_at: retrievedAt,
        message: localizedStatusMessage('win32', status, locale, cleanString(raw?.error_message)),
      };
    }

    let country = cleanString(raw.country);
    let countryCode = cleanString(raw.country_code);
    let region = cleanString(raw.region);
    let city = cleanString(raw.city);
    let district = cleanString(raw.district);

    if (!city && typeof raw.latitude === 'number' && Number.isFinite(raw.latitude)
      && typeof raw.longitude === 'number' && Number.isFinite(raw.longitude)) {
      try {
        const geocoded = await this.reverseGeocode(raw.latitude, raw.longitude, locale);
        if (geocoded) {
          country = country ?? cleanString(geocoded.country);
          countryCode = countryCode ?? cleanString(geocoded.country_code);
          region = region ?? cleanString(geocoded.region);
          city = cleanString(geocoded.city) ?? region;
          district = district ?? cleanString(geocoded.district);
        }
      } catch {
        // Fall through to unavailable if reverse geocode fails offline.
      }
    }

    city = city ?? region;
    if (district && city && district.toLowerCase() === city.toLowerCase()) {
      district = undefined;
    }

    if (!country && !region && !city) {
      return {
        status: 'unavailable',
        source: 'windows_geolocation',
        time_zone: timeZone,
        accuracy_level: 'unknown',
        retrieved_at: retrievedAt,
        message: localizedStatusMessage('win32', 'unavailable', locale, 'unable to resolve city name'),
      };
    }

    const formatted = formatAdministrativeAddress({ country, region, city, district }, locale);
    const result: SystemLocationResult = {
      status: 'ok',
      source: 'windows_geolocation',
      ...(country ? { country } : {}),
      ...(countryCode ? { country_code: countryCode } : {}),
      ...(region ? { region } : {}),
      ...(city ? { city } : {}),
      ...(district ? { district } : {}),
      ...(formatted ? { formatted_address: formatted } : {}),
      time_zone: timeZone,
      accuracy_level: 'city',
      cached: false,
      retrieved_at: retrievedAt,
    };

    this.cache.set(locale, { expiresAt: this.now() + this.cacheTtlMs, result });
    return result;
  }
}
