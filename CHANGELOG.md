# Changelog

All notable changes to this project are documented here. The project follows
[Semantic Versioning](https://semver.org/) from the first release on.

## 1.0.2 (not published yet)

- **Firefox's in-memory caches are emptied**: Firefox can reuse a stylesheet, and in Nightly also a
  script, from memory without any request IntactWarden could hold. IntactWarden serves the code it
  protects `no-store`, which keeps it out of those caches, but a file cached before IntactWarden
  started, or before a site came under protection, could be used unchecked by a later page, and so
  could code a page let through with **Proceed once** ran. IntactWarden now has Firefox empty those
  caches at those moments: when it starts in a browser session (also after it is installed, updated
  or turned on), when a site comes under protection (its permission granted, its server added) and
  before the first page after one let through with **Proceed once**. Firefox carries out at most 20
  such requests in 10 minutes per extension and ignores the rest, so IntactWarden makes them only
  then.
- **Minimum web vault versions**: a release older than this IntactWarden version accepts is now
  blocked as Build not verified, even if it matches its GitHub release, as old releases can have
  flaws that are publicly known. On the Bitwarden cloud that is a release from before the month
  three months before this IntactWarden version came out; on your own server, from before the month
  twelve months before. Every release raises both. On your own server **Proceed once** still lets
  such a page through.
- **Stricter on the Bitwarden cloud**: a build older than the newest one this browser saw on the
  cloud is now blocked as Build not verified instead of shown as Older build, and Build not
  verified has no **Proceed once** there. GitHub normally has a release before the cloud runs it,
  so this state is unusual on the cloud: use the Bitwarden apps and try again later. Your own server
  is unchanged.
- **Immutable releases**: when this browser first sees a release, IntactWarden now also records
  whether GitHub marks it immutable, so that its files and tag can no longer change. **Details**
  shows such a release as an immutable release, and a release recorded as immutable that GitHub
  later no longer marks immutable is Disputed.
- **A hint for rebuilt Vaultwarden web vaults**: a Mismatch on a Vaultwarden server now says that a
  web vault a distribution rebuilt from source (Arch Linux, NixOS) gives Mismatch too, and links to
  the guide's `WEB_VAULT_FOLDER` advice. The block itself is unchanged.
- **Wait before using a new release** (settings, off by default): for the number of hours you set,
  from 1 to 72, a page of a release GitHub published (or whose file it last uploaded) less than
  that long ago waits behind a page that says the release is new (New release, amber), so you can
  wait before you unlock your vault: a harmful release is sometimes found and withdrawn within
  hours. **Open anyway** there opens the release in every tab and is remembered; its pages are then
  New release until the time ends. Meanwhile, when a page of it loads, IntactWarden asks GitHub
  again, at most every 15 minutes per release, whether the release is still there unchanged: a
  release that is gone is Build not verified, one whose file or tag changed is Disputed. Once the
  time has passed, the release turns green after one more check, and a waiting page opens by
  itself.
- **A simpler popup**: clicking the icon shows the state's shield, a sentence, the site, the
  release it runs and what to do; in most states it fits Firefox's popup without scrolling.
  **Details** shows where the code comes from, what was checked (one tile per kind of file) and
  what is not checked, with a way back; **All files and headers** opens the Details page as before.
  The payment-script consent has its own view. Alerts and Settings are the bell and the gear at the
  top.

- **The release date in the popup**: next to the version, the popup shows when GitHub published
  the release, for releases this browser checks from this version on.
- **Payment scripts**: the consent before a payment script now first recommends account credit
  (PayPal or Bitcoin), which runs no script in the vault page. A new setting, **Never allow payment
  scripts**, removes the way to allow them.
- **Manifests are kept**: the code that builds manifests did not change, so this update keeps the
  manifests built by 1.0.1 and downloads no release again.
## 1.0.1 (2026-11-28)

- **Two GitHub permissions instead of four**: release files are downloaded through the GitHub API
  (`api.github.com`), which redirects to `release-assets.githubusercontent.com`. IntactWarden no
  longer contacts `github.com` or `objects.githubusercontent.com`, and `raw.githubusercontent.com`
  needs no permission because it answers with CORS headers. So IntactWarden no longer has access to
  `github.com`, where you may be signed in. Deep verify makes one more GitHub API request per
  release, which counts towards GitHub's limit of 60 requests an hour. If you update from 1.0.0,
  Firefox does not grant the new access to `api.github.com` by itself, so the setup page opens and
  you choose **Grant access**; the update removes the old access to `github.com`,
  `objects.githubusercontent.com` and `raw.githubusercontent.com`.
- **Every file AMO serves, apart from its signature, matches the release zip byte for byte**:
  `manifest.json` is now written the way AMO rewrites it when it signs a package (non-ASCII
  characters as `\u` escapes, no final newline), so every file can be compared byte for byte. In
  1.0.0 the two copies differed in this encoding only.
- **Manifests are built again once**: the code that builds manifests changed, so the update drops
  the manifests built by 1.0.0, and the next visit to each vault downloads its release from GitHub
  again (about 40–50 MB per release). This needs the access to `api.github.com` above: until you
  choose **Grant access**, every vault shows New build and, after 10 minutes, is blocked as Build
  not verified.
- **Fixes**: a large script from a slow self-hosted server no longer loses protection after 60
  seconds (the limit is now 5 minutes), and **Retry** on a Build not verified page answers at once
  when the release has become known, instead of downloading it again.

## 1.0.0 (2026-11-25), the first release

Published on [addons.mozilla.org](https://addons.mozilla.org/firefox/addon/intactwarden/) and as a
[GitHub release](https://github.com/phawrylak/IntactWarden/releases/tag/v1.0.0).

IntactWarden 1.0.0 checks, in desktop Firefox 153 or newer, that the web vault runs exactly the code
of the vendor's GitHub release, and blocks code that does not match.

- **Supported apps**: the Bitwarden web vault on `vault.bitwarden.com` and `vault.bitwarden.eu`,
  self-hosted Bitwarden (the official COMMERCIAL build), both including Secrets Manager, and the
  self-hosted Vaultwarden web vault.
- **Block only**: every page and code file of a protected site is held, hashed and released only if
  it matches the release; API responses are not held. A server that serves different code is
  blocked, with no override other than disabling the add-on.
- **Ways past, all limited to one page or one tab**: "Proceed once" for a build that no release
  explains; a stylesheet your own server generates, allowed for one tab; a Stripe, Braintree or
  PayPal script, allowed for one page load after a consent text.
- **Always blocked**: pages a self-hosted server renders itself (`/admin`, and SSO and identity pages
  with code of their own).
- **Expected files from GitHub, built in your browser**: the first visit to a vault downloads its
  release from GitHub once; deep verify checks GitHub's listed digest, pins it on first sight and
  builds the manifest locally, which an update keeps unless the code that builds manifests changed.
  If that fails, **Retry** on the blocked page asks GitHub again at once.
- **Your own servers**: add a self-hosted server by its address; IntactWarden asks for access to that
  server only. `http:` is accepted only for this computer (loopback).
- **States**: the toolbar icon and popup show each tab's state (green, amber, red, grey); a build
  that no release explains is amber, never red. Notifications for new red states can be turned off.
- **Privacy**: no telemetry, no project server, no third-party code in the package; the only network
  requests go to the protected sites and to GitHub ([privacy policy](docs/privacy.md)).
- **Languages**: the extension's interface is in English and Polish and follows Firefox's language.
- **Verifiable package**: reproducible builds, `SHA256SUMS`, GitHub build provenance, and
  `npm run verify-store-package` to compare an installed package with the release zip.
