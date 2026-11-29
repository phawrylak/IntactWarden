import {describe, expect, it} from 'vitest';
import type {CoreRef} from '../../src/contracts.ts';
import {newReleaseOf, waitEnd} from '../../src/policy/newRelease.ts';

const HOUR = 60 * 60 * 1000;
const RELEASED = Date.UTC(2026, 10, 20, 10, 0, 0);

const ref = (over: Partial<CoreRef> = {}): CoreRef => ({
  buildId: 'vaultwarden-web@2026.11.0+release',
  app: 'vaultwarden-web',
  variant: 'release',
  version: '2026.11.0',
  assurance: 'release-exact',
  sha256: 'a'.repeat(64),
  size: 1,
  source: 'deep-verify',
  addedAt: RELEASED + HOUR,
  status: 'current',
  releasedAt: RELEASED,
  checkedAt: RELEASED + HOUR,
  ...over,
});

describe('the waiting time for new releases', () => {
  it('holds a release younger than the waiting time', () => {
    expect(newReleaseOf(ref(), 6, RELEASED + 2 * HOUR)).toBe('recent');
    expect(newReleaseOf(ref(), 6, RELEASED + 6 * HOUR - 1)).toBe('recent');
  });

  it('once it has passed, holds the release until a check made after it', () => {
    const end = RELEASED + 6 * HOUR;
    expect(newReleaseOf(ref(), 6, end)).toBe('unchecked');
    expect(newReleaseOf(ref({checkedAt: end - 1}), 6, end + HOUR)).toBe('unchecked');
    expect(newReleaseOf(ref({checkedAt: end}), 6, end + HOUR)).toBeNull();
    // A release this browser first saw after the time had passed was checked by its deep verify.
    expect(newReleaseOf(ref({addedAt: end + HOUR, checkedAt: end + HOUR}), 6, end + HOUR)).toBe(
      null,
    );
  });

  it('holds nothing when it is off, or when the release time is unknown', () => {
    expect(newReleaseOf(ref(), 0, RELEASED + HOUR)).toBeNull();
    const bundled: CoreRef = {...ref({source: 'bundled'})};
    delete (bundled as {releasedAt?: number}).releasedAt;
    expect(newReleaseOf(bundled, 72, RELEASED + HOUR)).toBeNull();
  });

  it('ends the waiting time the given hours after the release time', () => {
    expect(waitEnd(ref(), 6)).toBe(RELEASED + 6 * HOUR);
    expect(waitEnd(ref(), 0)).toBeNull();
    const bundled: CoreRef = {...ref({source: 'bundled'})};
    delete (bundled as {releasedAt?: number}).releasedAt;
    expect(waitEnd(bundled, 6)).toBeNull();
  });

  it('counts whole hours up to 72', () => {
    expect(newReleaseOf(ref(), 72, RELEASED + 71 * HOUR)).toBe('recent');
    expect(newReleaseOf(ref({checkedAt: RELEASED + 72 * HOUR}), 72, RELEASED + 73 * HOUR)).toBe(
      null,
    );
  });
});
