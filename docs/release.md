# Release process

How IntactWarden is released to addons.mozilla.org (AMO, its only store) and maintained. Code and
policy ship in the package and no remote channel can change them: every fix is a new release. AMO's
version rollback is never used (it republishes an old package under a new number); a higher version
fixes a bad release.

A release is one `MAJOR.MINOR.PATCH` version, one signed tag
`v<version>` and one deterministic package, `intactwarden-<version>-firefox.zip`. The version is in
`extension/package.json` and `extension/manifest.json`; the build refuses a mismatch.

## Release checklist

1. **Prepare** the version in both files, a [CHANGELOG](../CHANGELOG.md) entry dated with the day of
   the tag (the tag's source tarball includes it), complete English and Polish strings, a
   [privacy policy](privacy.md) that still lists every network request, and the
   [AMO listing](../store/amo/README.md): the version's release notes
   ([in this shape](../store/amo/README.md#writing-release-notes)) and notes for the reviewer in
   `store/amo/versions/<version>/`, and any change to the listing (summary, description, developer
   comments, screenshots and captions, AMO's copy of the privacy policy). A changed summary starts
   AMO's content review. Raise the minimum web vault versions in
   `extension/src/policy/minimumVersion.ts` for that date: the Bitwarden cloud's to the month three
   months before it, the self-hosted one to the month twelve months before (release in 2026-11:
   `2026.8.0` and `2025.11.0`). `minimumVersion.test.ts` fails until they match the newest dated
   CHANGELOG entry. The releases the tests run against (the Bitwarden and Vaultwarden 2026.10.1
   corpora in `fixtures/corpora`, which the end-to-end sites are built from) must stay at or above
   the minimums: pin newer ones before a release would raise the cloud's past them (a release dated
   2027-02 or later); `minimumVersion.test.ts` checks the corpora.
2. **Merge** the pull request once `ci.yml` is green, then push the signed, annotated tag
   `v<version>` on `main`.
3. **Build, attest and publish** with `release-extension.yml`: it publishes the GitHub release,
   immutable, with the version's English release notes from `store/amo/versions/<version>/`
   (without the paragraph that links to that GitHub release) and how to check its files. There is
   no draft to review first, so the notes must be final at the tag. Check `SHA256SUMS` and the
   provenance of the published files ([how](security.md#check-it-yourself)).
4. **Submit to AMO**: the workflow's `amo` job then runs `tools/publish-amo.ts v<version>` with
   the AMO API key of the `amo` environment (if that environment requires a reviewer, the job
   waits for the maintainer's approval in the run). It checks the tag signature, `SHA256SUMS`, the
   provenance, the manifest and the version's notes at the tag, then uploads the attested zip
   unchanged, creates the version with the source tarball and the notes for the reviewer, and sets
   its release notes. If the job fails before AMO has the version, run the failed job again, or
   run it on the maintainer's computer (`bws run -- npm run publish:amo -- v<version>`;
   `--dry-run` only checks). If AMO refuses the release notes, the version is already
   submitted: do not run publish-amo again (AMO refuses a second version with the same number), but
   set the notes from `store/amo/versions/<version>/` on the version's page in AMO's Developer Hub.
   The first version was submitted on AMO's website instead, with the listing text.
5. **Update the listing** once AMO has approved the version: run `amo-listing.yml` from the tag
   (Actions → amo-listing → Run workflow → "Use workflow from" → Tags → `v<version>`), or on the
   maintainer's computer `bws run -- npm run amo:listing -- v<version>`. It reads `store/amo/` at
   the tag, refuses while AMO serves another version, sets the summary, description, developer
   comments and privacy policy that changed, uploads new or changed screenshots, deletes the ones no
   longer listed, fixes their order and captions, and then reads the listing back to check it. It
   sends one change every 21 s; AMO allows 10 an hour, so a larger update stops part way, never
   between an upload and its caption, and running the same command again an hour later finishes it
   (the workflow does that by itself, twice at most). `--dry-run` shows what would change: with the
   key it is exact; without it, the Markdown texts are compared by their words, so a change that
   only touches formatting is not shown.
6. **Compare**: `gh workflow run store-diff.yml`, then smoke-test the live listing on the current
   Firefox ESR and the latest release. The repository variable `AMO_LISTED` gates manual runs too
   (the job is skipped while it is not `true`); it is set to `true` once AMO serves 1.0.1, the first
   version whose files match the release zip byte for byte.

## CI

Nothing CI produces reaches the extension at runtime.

- `ci.yml` (pushes and pull requests to `main`): lint, typecheck, unit tests and link check on Node
  22 and 24; two builds that must be byte-identical; the corpus tests; the end-to-end suite in each
  pinned Firefox (the latest release, the minimum ESR and the newest beta), and once more in the
  latest release with the navigation script cache that Nightly turns on.
- `release-extension.yml` (a `v*` tag): requires an annotated tag on `main`, equal to the package
  version, signed by the release key (`RELEASE_KEY_FPR`). It builds twice and compares, adds the
  source tarball and `SHA256SUMS`, attests both with GitHub build provenance, publishes the
  release with the version's English release notes from `store/amo/versions/<version>/`, and then
  submits it to AMO with `publish:amo`.
- `amo-listing.yml` (run by hand from a `v*` tag): updates the AMO listing from `store/amo/` at
  that tag with `amo:listing`, once AMO serves that version.
- `store-diff.yml` (daily, once the repository variable `AMO_LISTED` is `true`): compares the
  package AMO serves with the attested release zip; only AMO's signature files may differ. AMO
  rewrites `manifest.json` when it signs a package, so the build writes it in AMO's encoding
  (`serializeManifest` in `extension/build/manifest.ts`).
- `cloud-canary.yml` (daily): `tools/cloud-canary.ts` reads the version `vault.bitwarden.com` and
  `vault.bitwarden.eu` serve, builds their cores from that `bitwarden/clients` release with the
  builders deep verify uses, and checks the live documents and the files they load against them.
  It fails when the builders refuse the release or a live file does not match, so a change in
  Bitwarden's deployment shows up before users see it. Run it locally with
  `node tools/cloud-canary.ts` (anonymous GitHub requests unless `GITHUB_TOKEN` is set).

## Repository hardening

`tools/workflows.test.ts` enforces the workflow rules: no default token permissions, exact triggers
and job permissions, actions pinned by commit SHA, `npm ci --ignore-scripts`, no secrets but the AMO
API key in the step that submits to AMO and in the one that updates the listing, no
`pull_request_target`, and the order of the release steps.

The release key, with every signing subkey, is on the maintainer's GitHub account and on
keys.openpgp.org. The AMO API key (its JWT issuer and secret, from AMO's Developer Hub, "Manage API
Keys") is stored on GitHub only as the secrets `AMO_API_KEY` and `AMO_API_SECRET` of the environment
`amo` (Settings → Environments), whose deployment rule admits only tags matching `v*`, so no branch,
pull request or other workflow can read it; only the step that submits to AMO and the one that
updates the listing do. The key can submit a version of any add-on of the account, and AMO can
approve a listed version automatically, before a person reviews it, so the environment can also
require the maintainer as a reviewer: each run then waits for an approval. For runs by hand the key
is also kept in Bitwarden Secrets Manager (`WEB_EXT_API_KEY`, `WEB_EXT_API_SECRET`), read by a
machine account limited to that project, with an expiring token; a key regenerated on AMO is
replaced in both places. Once the repository is public, before the first tag: private vulnerability
reporting, release immutability, a ruleset on `main` (changes only through pull requests, merged by
squash once every `ci.yml` job is green; no force-push or deletion) and a ruleset on `v*` tags (only
the maintainer creates, moves or deletes them).

## Maintenance

1. **New upstream release:** deep verify builds its manifest; no IntactWarden release is needed.
2. **Cloud derivation broken** (amber, blocked; `cloud-canary.yml` fails): fix
   `packages/core/src/derive/`, extend the test.
3. **DISPUTED release reported:** compare the reported digests, tag and immutable mark with GitHub
   and say publicly what happened.
4. **Compromised key or account:** revoke keys and tokens, have AMO disable the affected versions,
   release a fix from a newly signed tag and publish an advisory.
5. **Store rejection or delay:** answer with the source tarball and build instructions; fix forward.
