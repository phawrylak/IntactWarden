/**
 * The user's waiting time for new releases (Settings.releaseWaitHours). New releases are sometimes
 * withdrawn in their first hours, when someone finds that they are harmful; during the waiting time
 * a page of the release is NEW_RELEASE (amber), so the user can wait before unlocking the vault,
 * and the trust store asks GitHub again whether the release is still there unchanged
 * (TrustStore.checkRelease). The time counts from CoreRef.releasedAt: when GitHub published the
 * release or last uploaded its asset, whichever is later (an asset replaced in an old release
 * counts from its upload). Once it has passed, the release turns green only after a check made
 * after it: a release withdrawn in the meantime is then Build not verified. A core with no
 * releasedAt (bundled with IntactWarden, or built before it was recorded) is not held. Pure.
 */

import type {CoreRef, EpochMs, NewRelease} from '../contracts.ts';

const HOUR_MS = 60 * 60 * 1000;

/** When the waiting time for the release of `ref` ends; null when it is off or not recorded. */
export function waitEnd(ref: CoreRef, waitHours: number): EpochMs | null {
  return waitHours <= 0 || ref.releasedAt === undefined
    ? null
    : ref.releasedAt + waitHours * HOUR_MS;
}

/** Whether a page of the release of `ref` is NEW_RELEASE at `now`, and why; null when it is not. */
export function newReleaseOf(ref: CoreRef, waitHours: number, now: number): NewRelease | null {
  const end = waitEnd(ref, waitHours);
  if (end === null) return null;
  if (now < end) return 'recent';
  return (ref.checkedAt ?? 0) < end ? 'unchecked' : null;
}
