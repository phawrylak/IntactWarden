/**
 * The oldest web vault release this version of IntactWarden accepts, per deployment kind. A
 * release below it is blocked (BUILD_UNVERIFIED `below-minimum`), genuine or not: an old release
 * can have flaws that are fixed and public by now. Versions are YYYY.M.P, so the year and month say
 * when a release came out. Every release of IntactWarden raises both (docs/release.md): the
 * Bitwarden cloud's to the month three months before the release date, a self-hosted server's
 * (Bitwarden or Vaultwarden) to the month twelve months before. minimumVersion.test.ts checks them
 * against the newest dated CHANGELOG entry. Pure.
 */

import {compareVersions} from '../trust/common.ts';

export const MINIMUM_VERSION: Readonly<Record<'cloud' | 'self-hosted', string>> = Object.freeze({
  cloud: '2026.8.0',
  'self-hosted': '2025.11.0',
});

/** Whether `version` is older than the minimum of the deployment kind (a malformed one is). */
export function belowMinimum(kind: 'cloud' | 'self-hosted', version: string): boolean {
  return compareVersions(version, MINIMUM_VERSION[kind]) < 0;
}
