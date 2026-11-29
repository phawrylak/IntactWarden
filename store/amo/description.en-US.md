IntactWarden checks that the Bitwarden and Vaultwarden web vaults run exactly the code published on GitHub. **Code that does not match does not run.**

**Why**

End-to-end encryption in a web app is only as trustworthy as the JavaScript the server sends on each visit. A modified server could send code that captures your master password to you alone, and in practice no one would notice. IntactWarden compares that code byte for byte with the vendor's GitHub release before the page can use it. Your browser does the whole check; there is no project server.

**What it protects**

- The Bitwarden web vault, including Secrets Manager, on vault.bitwarden.com and vault.bitwarden.eu.
- Self-hosted Bitwarden (official images) and Vaultwarden web vaults: add your server in Settings, and IntactWarden asks for access to that server only.

**How it works**

- Firefox lets IntactWarden hold every page and code file of a protected site (HTML, scripts, styles, WASM, fonts) before any byte reaches the page. A file is released only if its hash is in the list of expected hashes for the page's build. API responses, which carry your vault data, are neither held nor read.
- The expected hashes are built in your browser from the GitHub release. On the first visit to a vault, and the first after each vault release, your browser downloads the release from GitHub (about 40–60 MB) and the page shows New build until it is checked.
- Different code is blocked, with no override other than disabling the add-on. A build that no release explains, or a release too old for this version of IntactWarden, is blocked too; on your own server, "Proceed once" lets one page load through. Payment scripts (Stripe, Braintree, PayPal) need your consent for one page load, and a setting refuses them for good.
- Optionally, a release published less than a set number of hours ago waits behind a page that says it is new, so you can wait before you unlock your vault: a harmful release is sometimes withdrawn within hours.
- The toolbar icon shows each tab's state: green (Verified), amber (not proven), red (evidence of an attack, or a page that could not be checked). Pin it to the toolbar: a page can fake anything it draws, so IntactWarden never shows "verified" inside one.

**What it does not do**

- It collects no data: no telemetry, analytics or accounts. It talks only to the protected sites and to GitHub.
- Green means that the page's code is the code of the GitHub release, not that the release is benign. API data, other extensions and a compromised device are out of scope.
- It runs only in desktop Firefox 153 or newer, not in Firefox for Android: only Firefox lets an extension check code before it runs.

**Open and verifiable**

Source code, documentation and the security model: https://github.com/phawrylak/IntactWarden. Builds are reproducible, every release zip comes with GitHub build provenance, and a public workflow compares the package served here with that zip every day. MIT licence.

IntactWarden is an independent project, not affiliated with or endorsed by Bitwarden, Inc. or the Vaultwarden project. "Bitwarden" is a trademark of Bitwarden, Inc.
