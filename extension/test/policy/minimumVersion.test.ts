/**
 * The minimum web vault versions follow the release date (docs/release.md): the Bitwarden cloud's
 * is the month three months before the newest dated CHANGELOG entry, a self-hosted server's the
 * month twelve months before. Dating a release without raising them fails here.
 */

import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {belowMinimum, MINIMUM_VERSION} from '../../src/policy/minimumVersion.ts';

const CHANGELOG = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8');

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
    expect(belowMinimum('cloud', '2026.7.12')).toBe(true);
    expect(belowMinimum('cloud', '2026.8.0')).toBe(false);
    expect(belowMinimum('cloud', '2026.10.1')).toBe(false);
    expect(belowMinimum('self-hosted', '2025.10.9')).toBe(true);
    expect(belowMinimum('self-hosted', '2025.11.0')).toBe(false);
    expect(belowMinimum('self-hosted', '2026.1.0')).toBe(false);
    expect(belowMinimum('cloud', 'web-v2026.11.0')).toBe(true);
  });
});
