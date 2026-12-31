#define NAPI_VERSION 6
#include <node_api.h>

#import <CoreLocation/CoreLocation.h>
#import <Foundation/Foundation.h>

#include <algorithm>
#include <memory>
#include <string>

namespace {

struct NativeLocationPayload {
  napi_deferred deferred = nullptr;
  std::string status;
  std::string country;
  std::string country_code;
  std::string region;
  std::string city;
  std::string district;
  std::string authorization_status;
  std::string error_message;
};

static std::string ToStdString(NSString* value) {
  if (!value) return {};
  const char* utf8 = [value UTF8String];
  return utf8 ? std::string(utf8) : std::string();
}

static std::string AuthorizationStatusName(CLAuthorizationStatus status) {
  switch (status) {
    case kCLAuthorizationStatusNotDetermined:
      return "not_determined";
    case kCLAuthorizationStatusRestricted:
      return "restricted";
    case kCLAuthorizationStatusDenied:
      return "denied";
    case kCLAuthorizationStatusAuthorizedAlways:
      return "authorized";
    default:
      return "unknown";
  }
}

static bool IsAuthorizedStatus(CLAuthorizationStatus status) {
  return status == kCLAuthorizationStatusAuthorizedAlways;
}

static void SetOptionalString(napi_env env, napi_value obj, const char* key, const std::string& value) {
  if (value.empty()) return;
  napi_value js_str = nullptr;
  if (napi_create_string_utf8(env, value.c_str(), value.size(), &js_str) == napi_ok) {
    napi_set_named_property(env, obj, key, js_str);
  }
}

static void ResolveLocationPromise(napi_env env, napi_value /*js_callback*/, void* /*context*/, void* data) {
  std::unique_ptr<NativeLocationPayload> payload(static_cast<NativeLocationPayload*>(data));
  if (!env || !payload || !payload->deferred) return;

  napi_value result = nullptr;
  if (napi_create_object(env, &result) != napi_ok) {
    napi_value fallback = nullptr;
    napi_get_undefined(env, &fallback);
    napi_resolve_deferred(env, payload->deferred, fallback);
    return;
  }

  SetOptionalString(env, result, "status", payload->status.empty() ? "unavailable" : payload->status);
  SetOptionalString(env, result, "country", payload->country);
  SetOptionalString(env, result, "country_code", payload->country_code);
  SetOptionalString(env, result, "region", payload->region);
  SetOptionalString(env, result, "city", payload->city);
  SetOptionalString(env, result, "district", payload->district);
  SetOptionalString(env, result, "authorization_status", payload->authorization_status);
  SetOptionalString(env, result, "error_message", payload->error_message);

  napi_resolve_deferred(env, payload->deferred, result);
}

}  // namespace

@interface SeedLocationSession : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) CLLocationManager* manager;
@property(nonatomic, strong) CLGeocoder* geocoder;
@property(nonatomic, copy) NSString* localeId;
@property(nonatomic, assign) double timeoutMs;
@property(nonatomic, assign) double authorizationTimeoutMs;
@property(nonatomic, assign) BOOL finished;
@property(nonatomic, assign) BOOL requestedAuthorization;
@property(nonatomic, assign) BOOL requestedLocation;
@property(nonatomic, assign) BOOL geocoding;
@property(nonatomic, assign) NSInteger retryCount;
@property(nonatomic, assign) napi_deferred deferred;
@property(nonatomic, assign) napi_threadsafe_function tsfn;
@property(nonatomic, strong) dispatch_source_t timer;
@end

static NSMutableSet<SeedLocationSession*>* ActiveLocationSessions(void) {
  static NSMutableSet<SeedLocationSession*>* sessions = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [NSMutableSet set];
  });
  return sessions;
}

@implementation SeedLocationSession

- (void)start {
  [ActiveLocationSessions() addObject:self];

  if (![CLLocationManager locationServicesEnabled]) {
    auto payload = std::make_unique<NativeLocationPayload>();
    payload->status = "service_disabled";
    payload->authorization_status = "service_disabled";
    payload->error_message = "System Location Services are disabled.";
    [self finishWithPayload:std::move(payload)];
    return;
  }

  self.manager = [[CLLocationManager alloc] init];
  self.manager.desiredAccuracy = kCLLocationAccuracyKilometer;
  self.manager.delegate = self;

  CLAuthorizationStatus auth = self.manager.authorizationStatus;
  if (auth == kCLAuthorizationStatusDenied || auth == kCLAuthorizationStatusRestricted) {
    auto payload = std::make_unique<NativeLocationPayload>();
    payload->status = "permission_denied";
    payload->authorization_status = AuthorizationStatusName(auth);
    payload->error_message = "Location access was denied or restricted by macOS.";
    [self finishWithPayload:std::move(payload)];
    return;
  }

  if (IsAuthorizedStatus(auth)) {
    [self armTimerWithMilliseconds:self.timeoutMs];
    [self requestLocationOnce];
    return;
  }

  // NotDetermined: prompt the user on demand using standard macOS WhenInUse authorization.
  self.requestedAuthorization = YES;
  [self armTimerWithMilliseconds:self.authorizationTimeoutMs];
  [self.manager requestWhenInUseAuthorization];
}

- (void)armTimerWithMilliseconds:(double)ms {
  if (self.timer) {
    dispatch_source_cancel(self.timer);
    self.timer = nil;
  }
  dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
  int64_t delayNs = static_cast<int64_t>(std::max(1000.0, ms)) * static_cast<int64_t>(NSEC_PER_MSEC);
  dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, delayNs), DISPATCH_TIME_FOREVER, 50 * NSEC_PER_MSEC);
  __weak SeedLocationSession* weakSelf = self;
  dispatch_source_set_event_handler(timer, ^{
    SeedLocationSession* strongSelf = weakSelf;
    if (!strongSelf || strongSelf.finished) return;
    CLAuthorizationStatus auth = strongSelf.manager ? strongSelf.manager.authorizationStatus : kCLAuthorizationStatusNotDetermined;
    auto payload = std::make_unique<NativeLocationPayload>();
    payload->status = "timeout";
    payload->authorization_status = AuthorizationStatusName(auth);
    payload->error_message = "Timed out waiting for macOS location resolution.";
    [strongSelf finishWithPayload:std::move(payload)];
  });
  self.timer = timer;
  dispatch_resume(timer);
}

- (void)requestLocationOnce {
  if (self.finished || self.requestedLocation || !self.manager) return;
  self.requestedLocation = YES;
  [self.manager requestLocation];
}

- (void)finishWithPayload:(std::unique_ptr<NativeLocationPayload>)payload {
  if (self.finished) return;
  self.finished = YES;

  if (self.timer) {
    dispatch_source_cancel(self.timer);
    self.timer = nil;
  }
  if (self.geocoder) {
    [self.geocoder cancelGeocode];
    self.geocoder = nil;
  }
  if (self.manager) {
    self.manager.delegate = nil;
    [self.manager stopUpdatingLocation];
    self.manager = nil;
  }

  payload->deferred = self.deferred;
  napi_threadsafe_function tsfn = self.tsfn;
  self.deferred = nullptr;
  self.tsfn = nullptr;

  if (tsfn) {
    NativeLocationPayload* raw = payload.release();
    napi_status callStatus = napi_call_threadsafe_function(tsfn, raw, napi_tsfn_blocking);
    if (callStatus != napi_ok) {
      delete raw;
    }
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  }

  [ActiveLocationSessions() removeObject:self];
}

- (void)locationManagerDidChangeAuthorization:(CLLocationManager*)manager {
  if (self.finished) return;
  CLAuthorizationStatus auth = manager.authorizationStatus;
  if (auth == kCLAuthorizationStatusDenied || auth == kCLAuthorizationStatusRestricted) {
    auto payload = std::make_unique<NativeLocationPayload>();
    payload->status = "permission_denied";
    payload->authorization_status = AuthorizationStatusName(auth);
    payload->error_message = "Location access was denied or restricted by macOS.";
    [self finishWithPayload:std::move(payload)];
    return;
  }
  if (IsAuthorizedStatus(auth)) {
    [self armTimerWithMilliseconds:self.timeoutMs];
    [self requestLocationOnce];
    return;
  }
  if (auth == kCLAuthorizationStatusNotDetermined && !self.requestedAuthorization) {
    self.requestedAuthorization = YES;
    [self armTimerWithMilliseconds:self.authorizationTimeoutMs];
    [manager requestWhenInUseAuthorization];
  }
}

- (void)locationManager:(CLLocationManager*)manager didUpdateLocations:(NSArray<CLLocation*>*)locations {
  if (self.finished || self.geocoding) return;
  CLLocation* location = locations.lastObject;
  if (!location) return;

  self.geocoding = YES;
  [manager stopUpdatingLocation];

  NSLocale* preferredLocale =
      (self.localeId && self.localeId.length > 0) ? [NSLocale localeWithLocaleIdentifier:self.localeId] : [NSLocale currentLocale];
  self.geocoder = [[CLGeocoder alloc] init];

  CLAuthorizationStatus auth = manager.authorizationStatus;
  __weak SeedLocationSession* weakSelf = self;
  [self.geocoder reverseGeocodeLocation:location
                        preferredLocale:preferredLocale
                      completionHandler:^(NSArray<CLPlacemark*>* placemarks, NSError* error) {
                        dispatch_async(dispatch_get_main_queue(), ^{
                          SeedLocationSession* strongSelf = weakSelf;
                          if (!strongSelf || strongSelf.finished) return;

                          CLPlacemark* placemark = placemarks.firstObject;
                          auto payload = std::make_unique<NativeLocationPayload>();
                          payload->authorization_status = AuthorizationStatusName(auth);

                          if (placemark) {
                            NSString* country = placemark.country;
                            NSString* countryCode = placemark.ISOcountryCode;
                            NSString* region = placemark.administrativeArea;
                            NSString* city = placemark.locality;
                            if (!city || city.length == 0) {
                              city = placemark.subAdministrativeArea;
                            }
                            if (!city || city.length == 0) {
                              city = placemark.administrativeArea;
                            }
                            NSString* district = placemark.subLocality;

                            payload->country = ToStdString(country);
                            payload->country_code = ToStdString(countryCode);
                            payload->region = ToStdString(region);
                            payload->city = ToStdString(city);
                            payload->district = ToStdString(district);
                          }

                          if (!payload->city.empty() || !payload->region.empty() || !payload->country.empty()) {
                            payload->status = "ok";
                          } else {
                            payload->status = "unavailable";
                            payload->error_message = error ? ToStdString(error.localizedDescription)
                                                           : "Apple CoreLocation reverse geocoder returned no administrative location.";
                          }

                          [strongSelf finishWithPayload:std::move(payload)];
                        });
                      }];
}

- (void)locationManager:(CLLocationManager*)manager didFailWithError:(NSError*)error {
  if (self.finished || self.geocoding) return;

  CLAuthorizationStatus auth = manager.authorizationStatus;
  if ([error.domain isEqualToString:kCLErrorDomain] && error.code == kCLErrorDenied) {
    auto payload = std::make_unique<NativeLocationPayload>();
    payload->status = "permission_denied";
    payload->authorization_status = AuthorizationStatusName(auth);
    payload->error_message = ToStdString(error.localizedDescription);
    [self finishWithPayload:std::move(payload)];
    return;
  }

  if ([error.domain isEqualToString:kCLErrorDomain] && error.code == kCLErrorLocationUnknown && self.retryCount < 1) {
    self.retryCount += 1;
    __weak SeedLocationSession* weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      SeedLocationSession* strongSelf = weakSelf;
      if (!strongSelf || strongSelf.finished || !strongSelf.manager) return;
      [strongSelf.manager requestLocation];
    });
    return;
  }

  auto payload = std::make_unique<NativeLocationPayload>();
  payload->status = "unavailable";
  payload->authorization_status = AuthorizationStatusName(auth);
  payload->error_message = error ? ToStdString(error.localizedDescription) : "macOS CoreLocation failed to determine location.";
  [self finishWithPayload:std::move(payload)];
}

@end

namespace {

static std::string ReadOptionalUtf8Property(napi_env env, napi_value obj, const char* key, size_t max_len) {
  napi_value val = nullptr;
  if (napi_get_named_property(env, obj, key, &val) != napi_ok || !val) return {};
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, val, &type) != napi_ok || type != napi_string) return {};
  size_t length = 0;
  if (napi_get_value_string_utf8(env, val, nullptr, 0, &length) != napi_ok || length == 0) return {};
  size_t clamped = std::min(length, max_len);
  std::string out(clamped, '\0');
  size_t copied = 0;
  if (napi_get_value_string_utf8(env, val, out.data(), clamped + 1, &copied) != napi_ok) return {};
  out.resize(copied);
  return out;
}

static double ReadOptionalNumberProperty(napi_env env, napi_value obj, const char* key, double fallback) {
  napi_value val = nullptr;
  if (napi_get_named_property(env, obj, key, &val) != napi_ok || !val) return fallback;
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, val, &type) != napi_ok || type != napi_number) return fallback;
  double num = fallback;
  if (napi_get_value_double(env, val, &num) != napi_ok) return fallback;
  return num;
}

static napi_value GetCurrentLocation(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {nullptr};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  std::string locale;
  double timeoutMs = 15000.0;
  double authTimeoutMs = 45000.0;

  if (argc >= 1 && argv[0]) {
    napi_valuetype argType = napi_undefined;
    if (napi_typeof(env, argv[0], &argType) == napi_ok && argType == napi_object) {
      locale = ReadOptionalUtf8Property(env, argv[0], "locale", 64);
      timeoutMs = std::clamp(ReadOptionalNumberProperty(env, argv[0], "timeoutMs", 15000.0), 1000.0, 60000.0);
      authTimeoutMs = std::clamp(
          ReadOptionalNumberProperty(env, argv[0], "authorizationTimeoutMs", std::max(timeoutMs, 45000.0)),
          timeoutMs,
          120000.0);
    }
  }

  napi_deferred deferred = nullptr;
  napi_value promise = nullptr;
  if (napi_create_promise(env, &deferred, &promise) != napi_ok) {
    napi_throw_error(env, nullptr, "Failed to create Promise for getCurrentLocation.");
    return nullptr;
  }

  napi_value resourceName = nullptr;
  napi_create_string_utf8(env, "seed_macos_core_location", NAPI_AUTO_LENGTH, &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(
          env,
          nullptr,
          nullptr,
          resourceName,
          1,
          1,
          nullptr,
          nullptr,
          nullptr,
          ResolveLocationPromise,
          &tsfn) != napi_ok) {
    napi_value err = nullptr;
    napi_value msg = nullptr;
    napi_create_string_utf8(env, "Failed to create threadsafe callback for CoreLocation.", NAPI_AUTO_LENGTH, &msg);
    napi_create_error(env, nullptr, msg, &err);
    napi_reject_deferred(env, deferred, err);
    return promise;
  }

  NSString* nsLocale = locale.empty() ? nil : [NSString stringWithUTF8String:locale.c_str()];

  dispatch_async(dispatch_get_main_queue(), ^{
    SeedLocationSession* session = [[SeedLocationSession alloc] init];
    session.localeId = nsLocale;
    session.timeoutMs = timeoutMs;
    session.authorizationTimeoutMs = authTimeoutMs;
    session.deferred = deferred;
    session.tsfn = tsfn;
    [session start];
  });

  return promise;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value fn = nullptr;
  if (napi_create_function(env, "getCurrentLocation", NAPI_AUTO_LENGTH, GetCurrentLocation, nullptr, &fn) == napi_ok) {
    napi_set_named_property(env, exports, "getCurrentLocation", fn);
  }
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)

}  // namespace
