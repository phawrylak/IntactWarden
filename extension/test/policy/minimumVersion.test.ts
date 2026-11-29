/**
 * The minimum web vault versions follow the release date (docs/release.md): the Bitwarden cloud's
 * is the month three months before the newest dated CHANGELOG entry, a self-hosted server's the
 * month twelve months before. Dating a release without raising them fails here.
 */

import {readdirSync, readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {belowMinimum, MINIMUM_VERSION} from '../../src/policy/minimumVersion.ts';

const CHANGELOG = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8');
const CORPORA = new URL('../../../fixtures/corpora/', import.meta.url);

/** "YYYY.M.0" of the month `back` months before `year`-`month`. */
function monthsBefore(year: number, month: number, back: number): string {
  const m = year * 12 + (month - 1) - back;
  return `${Math.floor(m / 12)}.${(m % 12) + 1}.0`;
}

describe('minimum web vault versions', () => {
  it('follow the date of the newest dated CHANGELOG entry', () => {
    // The CHANGELOG lists the newest release first; an entry "(not published yet)" has no date.
    const dated = /^## \d+\.\d+\.\d+ \((\d{4})-(\d{2})-\d{2}\)/m.exec(CHANGELOG);
    expect(dated, 'a dated CHANGELOG heading').not.toBeNull();
    const [year, month] = [Number(dated![1]), Number(dated![2])];
    expect(MINIMUM_VERSION).toEqual({
      cloud: monthsBefore(year, month, 3),
      'self-hosted': monthsBefore(year, month, 12),
    });
  });

  it('counts back across a year', () => {
    expect(monthsBefore(2026, 11, 3)).toBe('2026.8.0');
    expect(monthsBefore(2026, 11, 12)).toBe('2025.11.0');
    expect(monthsBefore(2027, 2, 3)).toBe('2026.11.0');
    expect(monthsBefore(2027, 1, 12)).toBe('2026.1.0');
  });

  it('compares versions numerically, a malformed one as below', () => {
    for (const kind of ['cloud', 'self-hosted'] as const) {
      const [year, month] = MINIMUM_VERSION[kind].split('.').map(Number) as [number, number];
      const before = monthsBefore(year, month, 1).replace(/\.0$/, '.12');
      expect(belowMinimum(kind, before), `${kind} ${before}`).toBe(true);
      expect(belowMinimum(kind, MINIMUM_VERSION[kind]), kind).toBe(false);
      expect(belowMinimum(kind, `${year}.${month}.10`), kind).toBe(false);
      expect(belowMinimum(kind, `${year + 1}.1.0`), kind).toBe(false);
      expect(belowMinimum(kind, `web-v${year + 1}.1.0`), kind).toBe(true);
    }
  });

  it('leave the releases the tests are pinned to at or above them', () => {
    // The unit, corpus and end-to-end tests run against these releases (Bitwarden's on the cloud
    // and on a self-hosted server). Pin newer ones before a minimum passes them (docs/release.md).
    const locks = readdirSync(CORPORA).filter(f => f.endsWith('.lock.json'));
    expect(locks.length).toBeGreaterThan(0);
    for (const lock of locks) {
      const {repo, tag} = JSON.parse(readFileSync(new URL(lock, CORPORA), 'utf8')).release;
      const version = String(tag).replace(/^(web-)?v/, '');
      const kinds =
        repo === 'bitwarden/clients'
          ? (['cloud', 'self-hosted'] as const)
          : (['self-hosted'] as const);
      for (const kind of kinds)
        expect(belowMinimum(kind, version), `${lock} (${kind})`).toBe(false);
    }
  });
});
