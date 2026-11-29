/**
 * Releases the user chose to open within the waiting time for new releases: "Open anyway" on the
 * blocked page of a NEW_RELEASE denial. Kept per release ("<app>@<version>", every variant and
 * region of it) in storage.local, so the choice holds in every tab and after a restart; a page of
 * an opened release is still NEW_RELEASE (amber) but no longer held. Entries older than KEEP_MS
 * are dropped when one is added: by then the waiting time of that release has long passed.
 *
 * A choice made in a private window goes to storage.session only (memory, never written to disk),
 * holds in private windows only, and goes when the last private tab closes, like their alerts.
 */

import {LOCAL_KEYS, type AppId, type EpochMs} from '../contracts.ts';
import type {LocalStore, SessionStore} from '../platform/storage.ts';

/** How long a choice is kept (far longer than the longest waiting time, 72 hours). */
export const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const PRIVATE_KEY = 's:v1:private:openedReleases';

const keyOf = (app: AppId, version: string): string => `${app}@${version}`;

/** Well-formed entries of a stored map (storage.local is reachable from content scripts). */
function entriesOf(raw: unknown): Record<string, EpochMs> {
  const out: Record<string, EpochMs> = {};
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) out[k] = v;
    }
  }
  return out;
}

export class OpenedReleases {
  readonly #local: LocalStore;
  readonly #session: SessionStore;
  readonly #now: () => number;
  #opened: Record<string, EpochMs> = {};
  #private: Record<string, EpochMs> = {};

  constructor(local: LocalStore, session: SessionStore, now: () => number) {
    this.#local = local;
    this.#session = session;
    this.#now = now;
  }

  async load(): Promise<void> {
    this.#opened = entriesOf(await this.#local.get(LOCAL_KEYS.openedReleases));
    this.#private = entriesOf(await this.#session.get<unknown>(PRIVATE_KEY));
  }

  /** Whether the user opened the release, in any window or (for a private one) a private one. */
  has(app: AppId, version: string, privateWindow: boolean): boolean {
    const key = keyOf(app, version);
    return this.#opened[key] !== undefined || (privateWindow && this.#private[key] !== undefined);
  }

  async add(app: AppId, version: string, privateWindow: boolean): Promise<void> {
    const now = this.#now();
    const kept: Record<string, EpochMs> = {};
    const from = privateWindow ? this.#private : this.#opened;
    for (const [k, at] of Object.entries(from)) if (now - at < KEEP_MS) kept[k] = at;
    kept[keyOf(app, version)] = now;
    if (privateWindow) {
      this.#private = kept;
      await this.#session.set({[PRIVATE_KEY]: kept});
    } else {
      this.#opened = kept;
      await this.#local.set(LOCAL_KEYS.openedReleases, kept);
    }
  }

  /** The last private tab closed: forget the choices private windows made. */
  async purgePrivate(): Promise<void> {
    this.#private = {};
    await this.#session.remove(PRIVATE_KEY);
  }
}
