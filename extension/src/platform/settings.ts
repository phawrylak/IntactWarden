/**
 * Settings store: storage.local `l:v1:settings`, with DEFAULT_SETTINGS for anything missing or
 * malformed; changes are broadcast to the extension pages (SETTINGS_UPDATED). The background is the
 * only writer.
 */

import {
  DEFAULT_SETTINGS,
  LOCAL_KEYS,
  RELEASE_WAIT_MAX_HOURS,
  type Settings,
  type SettingsPatch,
} from '../contracts.ts';
import {errorName, logWarn} from './guard.ts';
import {broadcast, type Router} from './messaging.ts';
import {createLocalStore} from './storage.ts';
import type {Ext} from './webext.ts';

export interface SettingsStore {
  ready(): Promise<Settings>;
  /** Current settings (DEFAULT_SETTINGS before ready() resolves). */
  get(): Settings;
  update(patch: SettingsPatch): Promise<Settings>;
  /** Called after each update with the new settings (the background's own listeners). */
  onChange(listener: (settings: Settings) => void): void;
}

const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
/** A whole number of hours from 0 to RELEASE_WAIT_MAX_HOURS, or `d`. */
const hours = (v: unknown, d: number): number =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= RELEASE_WAIT_MAX_HOURS
    ? (v as number)
    : d;
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Validates anything into Settings: bad fields fall back to defaults; unknown keys are dropped. */
export function normalizeSettings(raw: unknown): Settings {
  const r = obj(raw);
  const d = DEFAULT_SETTINGS;
  return {
    v: 1,
    notifications: bool(r.notifications, d.notifications),
    releaseWaitHours: hours(r.releaseWaitHours, d.releaseWaitHours),
    neverAllowPaymentScripts: bool(r.neverAllowPaymentScripts, d.neverAllowPaymentScripts),
  };
}

export function applySettingsPatch(current: Settings, patch: SettingsPatch): Settings {
  return normalizeSettings({...current, ...obj(patch)});
}

export function createSettingsStore(ext: Ext): SettingsStore {
  const local = createLocalStore(ext);
  let current: Settings = DEFAULT_SETTINGS;
  let chain: Promise<unknown> = Promise.resolve();
  const listeners: ((settings: Settings) => void)[] = [];
  const loaded = (async () => {
    try {
      current = normalizeSettings(await local.get(LOCAL_KEYS.settings));
    } catch (e) {
      logWarn('settings-load', {error: errorName(e)});
      current = DEFAULT_SETTINGS;
    }
    return current;
  })();
  return {
    ready: () => loaded,
    get: () => current,
    onChange: listener => void listeners.push(listener),
    update(patch) {
      const run = chain.then(async () => {
        await loaded;
        const next = applySettingsPatch(current, patch);
        current = next;
        await local.set(LOCAL_KEYS.settings, next);
        broadcast(ext, 'SETTINGS_UPDATED', {settings: next});
        for (const l of listeners) {
          try {
            l(next);
          } catch (e) {
            logWarn('settings-listener', {error: errorName(e)});
          }
        }
        return next;
      });
      chain = run.catch(() => undefined);
      return run;
    },
  };
}

export function registerSettingsHandlers(router: Router, store: SettingsStore): void {
  // The current settings, not the ones `ready()` loaded at start (they change with every update).
  router.handle('UI_GET_SETTINGS', async () => {
    await store.ready();
    return store.get();
  });
  router.handle('UI_SET_SETTINGS', async ({patch}) => store.update(patch));
}
