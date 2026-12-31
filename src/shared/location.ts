export type SystemLocationStatus =
  | 'ok'
  | 'permission_denied'
  | 'service_disabled'
  | 'unavailable'
  | 'timeout';

export type SystemLocationSource =
  | 'macos_core_location'
  | 'windows_geolocation'
  | 'none';

export type SystemLocationResult = {
  status: SystemLocationStatus;
  source: SystemLocationSource;
  country?: string;
  country_code?: string;
  region?: string;
  city?: string;
  district?: string;
  formatted_address?: string;
  time_zone: string;
  accuracy_level: 'city' | 'unknown';
  cached?: boolean;
  retrieved_at: string;
  message?: string;
};
