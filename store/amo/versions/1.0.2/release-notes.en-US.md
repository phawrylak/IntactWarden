IntactWarden 1.0.2 can wait before a new release, has a simpler popup and closes a few ways around its checks.

**New**

- **Wait before using a new release** (Settings, off by default): for the number of hours you set, from 1 to 72, a page of a new release waits behind a page that says so, because harmful releases are sometimes found and withdrawn within hours. "Open anyway" opens the release; meanwhile IntactWarden asks GitHub again whether it is still there unchanged.
- **A simpler popup**: the state, the site and the release it runs, with the date GitHub published it, come first; Details shows where the code comes from and what was checked.
- **Immutable releases**: IntactWarden records whether GitHub marks a release immutable, so that its files and tag can no longer change, and a release that later loses the mark is Disputed.

**Changed**

- **Payment scripts**: before you allow a Stripe, Braintree or PayPal script, IntactWarden recommends adding account credit instead (PayPal or Bitcoin, no script in the vault page), and Settings can turn the offer off for good.
- **Minimum web vault versions**: a release more than about three months older than this version on the Bitwarden cloud, or twelve months on your own server, is blocked as "Build not verified", even if it matches GitHub.
- **Stricter on the Bitwarden cloud**: a build older than the newest one this browser saw there is blocked, and "Build not verified" has no "Proceed once" there.
- A Mismatch on a Vaultwarden server now points to the guide for web vaults that a distribution (Arch Linux, NixOS) rebuilt from source.

**Fixed**

- A stylesheet, or in Firefox Nightly a script, that Firefox kept in memory from before IntactWarden started, from before a site came under protection, or from a page let through with "Proceed once" can no longer be used unchecked.

**Updating from 1.0.1**

- Nothing to do: the manifests built by 1.0.1 are kept, so no release is downloaded again.

Apart from AMO's signature, every file of this package is byte-identical to the GitHub release v1.0.2: https://github.com/phawrylak/IntactWarden/releases/tag/v1.0.2
