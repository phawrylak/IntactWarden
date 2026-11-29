Fewer permissions: access to two GitHub hosts instead of four, and no longer to github.com, where you may be signed in. Release files now come through the GitHub API (api.github.com and release-assets.githubusercontent.com).

Updating from 1.0.0: Firefox does not grant new permissions on an update, so IntactWarden opens its setup page. Choose "Grant access" to allow api.github.com; until you do, vaults are blocked as "Build not verified". The first visit to each vault then downloads its release from GitHub once more (about 40-50 MB).

Fixes: a large script from a slow self-hosted server no longer loses protection after 60 seconds, and Retry answers at once when the release is already known.

Apart from AMO's signature, every file of this package is byte-identical to the GitHub release v1.0.1: https://github.com/phawrylak/IntactWarden/releases/tag/v1.0.1
