import { createInstance, type i18n } from 'i18next';
import { useCallback, useSyncExternalStore } from 'react';
import { enUS } from './locales/en-US';
import { zhCN } from './locales/zh-CN';

export type SeedUiLocale = string;

export const SEED_WORKBENCH_LOCALE_EVENT = 'seed-workbench:locale-change';
const DEFAULT_SEED_UI_LOCALE = 'zh-CN';

export function normalizeUiLocale(raw?: string | null): SeedUiLocale {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_SEED_UI_LOCALE;
  try {
    return Intl.getCanonicalLocales(trimmed)[0] ?? trimmed;
  } catch {
    return trimmed;
  }
}

export function getUiLocale(): SeedUiLocale {
  if (typeof document === 'undefined') return DEFAULT_SEED_UI_LOCALE;
  return normalizeUiLocale(document.documentElement.getAttribute('lang'));
}

const listeners = new Set<() => void>();
const changeListeners = new Set<(locale: SeedUiLocale) => void>();
const resourceListeners = new Set<() => void>();
let resourceVersion = 0;
let observerInstalled = false;
let lastNotifiedLocale: SeedUiLocale | null = null;

function subscribeResourceVersion(listener: () => void): () => void {
  resourceListeners.add(listener);
  return () => {
    resourceListeners.delete(listener);
  };
}

function notifyLocaleListeners(): void {
  const next = getUiLocale();
  if (lastNotifiedLocale === next) return;
  lastNotifiedLocale = next;

  if (seedUiI18n.language !== next) {
    void seedUiI18n.changeLanguage(next);
  }
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore individual subscriber errors.
    }
  }
  for (const listener of changeListeners) {
    try {
      listener(next);
    } catch {
      // Ignore individual subscriber errors.
    }
  }
}

function ensureLocaleObservers(): void {
  if (observerInstalled || typeof document === 'undefined') return;
  observerInstalled = true;
  lastNotifiedLocale = getUiLocale();

  if (typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.attributeName === 'lang') {
          notifyLocaleListeners();
          break;
        }
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang'],
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener(SEED_WORKBENCH_LOCALE_EVENT, () => {
      notifyLocaleListeners();
    });
  }
}

function subscribeUiLocale(listener: () => void): () => void {
  ensureLocaleObservers();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Subscribe to host UI locale changes triggered via `<html lang>` mutations or host locale events.
 */
export function onUiLocaleChange(listener: (locale: SeedUiLocale) => void): () => void {
  ensureLocaleObservers();
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

/**
 * Reactively reads the active UI locale from `<html lang>` and host locale-sync events.
 */
export function useUiLocale(): SeedUiLocale {
  return useSyncExternalStore(subscribeUiLocale, getUiLocale, () => DEFAULT_SEED_UI_LOCALE);
}

const seedUiI18n: i18n = createInstance();
void seedUiI18n.init({
  initAsync: false,
  lng: getUiLocale(),
  fallbackLng: DEFAULT_SEED_UI_LOCALE,
  defaultNS: 'translation',
  ns: ['translation'],
  interpolation: { escapeValue: false },
  returnNull: false,
  returnEmptyString: true,
  resources: {
    'zh-CN': { translation: zhCN },
    'en-US': { translation: enUS },
  },
});

/**
 * Register or extend translations for a UI locale without modifying shared components.
 */
export function registerSeedUiTranslations(locale: string, messages: Record<string, unknown>): void {
  const canonical = normalizeUiLocale(locale);
  seedUiI18n.addResourceBundle(canonical, 'translation', messages, true, true);
  resourceVersion += 1;
  for (const listener of resourceListeners) {
    try {
      listener();
    } catch {
      // Ignore individual subscriber errors.
    }
  }
}

export function tSeedUi(key: string, options?: Record<string, unknown>, locale = getUiLocale()): string {
  return String(seedUiI18n.t(key, { ...(options ?? {}), lng: locale }));
}

export function tSeedUiList(key: string, locale = getUiLocale()): string[] {
  const raw = seedUiI18n.t(key, { lng: locale, returnObjects: true });
  return Array.isArray(raw) ? raw.map((item) => String(item)) : [];
}

/**
 * Hook returning `t`, `tList`, and `locale` backed by i18next for shared Seed UI components.
 */
export function useSeedUiI18n() {
  const locale = useUiLocale();
  const version = useSyncExternalStore(subscribeResourceVersion, () => resourceVersion, () => 0);
  const t = useCallback(
    (key: string, options?: Record<string, unknown>) => tSeedUi(key, options, locale),
    [locale, version],
  );
  const tList = useCallback((key: string) => tSeedUiList(key, locale), [locale, version]);
  return { t, tList, locale };
}
