import {describe, expect, it} from 'vitest';
import {KEEP_MS, OpenedReleases} from '../../src/engine/openedReleases.ts';
import {createLocalStore, createSessionStore} from '../../src/platform/storage.ts';
import {FakeArea} from './helpers/fakeExt.ts';

describe('releases opened within the waiting time', () => {
  function setup(local = new FakeArea(), session = new FakeArea()) {
    let now = 1_000_000;
    const ext = {storage: {local, session}} as never;
    const opened = new OpenedReleases(createLocalStore(ext), createSessionStore(ext), () => now);
    return {opened, local, session, at: (ms: number) => (now = ms)};
  }

  it('keeps a choice per release in storage.local, for every window and after a restart', async () => {
    const {opened, local, session} = setup();
    await opened.load();
    expect(opened.has('vaultwarden-web', '2026.11.0', false)).toBe(false);
    await opened.add('vaultwarden-web', '2026.11.0', false);
    expect(opened.has('vaultwarden-web', '2026.11.0', false)).toBe(true);
    expect(opened.has('vaultwarden-web', '2026.11.0', true)).toBe(true);
    expect(opened.has('vaultwarden-web', '2026.11.1', false)).toBe(false);
    expect(opened.has('bitwarden-web', '2026.11.0', false)).toBe(false);
    const again = setup(local, session).opened;
    await again.load();
    expect(again.has('vaultwarden-web', '2026.11.0', false)).toBe(true);
  });

  it("keeps a private window's choice in storage.session, for private windows, until they close", async () => {
    const {opened, local, session} = setup();
    await opened.load();
    await opened.add('vaultwarden-web', '2026.11.0', true);
    expect(local.data.size).toBe(0);
    expect(opened.has('vaultwarden-web', '2026.11.0', true)).toBe(true);
    expect(opened.has('vaultwarden-web', '2026.11.0', false)).toBe(false);
    await opened.purgePrivate();
    expect(opened.has('vaultwarden-web', '2026.11.0', true)).toBe(false);
    expect(session.data.size).toBe(0);
  });

  it('drops choices older than KEEP_MS when it adds one, and ignores malformed entries', async () => {
    const local = new FakeArea();
    local.data.set('l:v1:openedReleases', {'vaultwarden-web@1': 'x', 'vaultwarden-web@2': -1});
    const {opened, at} = setup(local);
    await opened.load();
    expect(opened.has('vaultwarden-web', '1', false)).toBe(false);
    expect(opened.has('vaultwarden-web', '2', false)).toBe(false);
    await opened.add('vaultwarden-web', '2026.11.0', false);
    at(1_000_000 + KEEP_MS);
    await opened.add('vaultwarden-web', '2026.12.0', false);
    expect(local.data.get('l:v1:openedReleases')).toEqual({
      'vaultwarden-web@2026.12.0': 1_000_000 + KEEP_MS,
    });
  });
});
