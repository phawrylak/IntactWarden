# The AMO listing

Everything addons.mozilla.org shows about IntactWarden, kept with the code so that it changes in
pull requests and ships with the release it describes. Two tools send it
([release process](../../docs/release.md)), both from the files at a release tag:

- `npm run publish:amo -- v<version>` submits the version with its notes from `versions/<version>/`;
  the release workflow runs it once the GitHub release is published.
- `npm run amo:listing -- v<version>` brings the listing in line with the other files, once AMO has
  approved that version: the listing is shown to everyone at once and belongs to no version, so it
  must not describe a version AMO does not serve yet. The workflow `amo-listing.yml`, run by hand
  from the tag, does the same on GitHub.

| File | AMO field |
|---|---|
| `summary.en-US.txt`, `summary.pl.txt` | Summary, at most 250 characters, plain text; a changed summary starts AMO's content review, and the new text is live at once |
| `description.en-US.md`, `description.pl.md` | Description |
| `developer-comments.en-US.md`, `developer-comments.pl.md` | Developer comments |
| `privacy-policy.en-US.md` | Privacy policy, in English only; it must agree with [docs/privacy.md](../../docs/privacy.md) |
| `screenshots.json`, `screenshots/*.png` | Screenshots, in this order, with English and Polish captions |
| `versions/<version>/release-notes.en-US.md`, `release-notes.pl.md` | The version's release notes; the English ones are also the GitHub release's notes, without the paragraph that links to that GitHub release |
| `versions/<version>/reviewer-notes.txt` | Notes for AMO's reviewer, in English, not public |

## Writing for AMO

AMO accepts a small Markdown subset in the description, the developer comments, the privacy
policy and the release notes: bold, italic, links and lists, but no headings, so bold lines stand in
for them. AMO removes a heading or an image together with its text, so `amo:listing` refuses both.
Bare addresses become links, which AMO routes through its outgoing-link redirector. Leading and
trailing blank lines are trimmed.

AMO keeps the texts as written. With the AMO key, `amo:listing` compares every text with AMO's copy
as written, formatting included, and sends each one that differs. Edit the listing only here: the
next run puts these files back over edits made on AMO's website. A dry run without the key compares
the description, the developer comments and the privacy policy by their words alone, so it does not
show a change that only touches their formatting.

## Writing release notes

The release notes of a version are shown on AMO and, in English, as the notes of its GitHub
release, so they use only what both show alike: one opening sentence, then a bold line for each
section with a list under it, and the link to the GitHub release as the last paragraph (the GitHub
release leaves that paragraph out). Leave out a section with nothing in it; keep each item on one
line, starting with a bold name for a new feature. Write both languages in the same shape:
`tools/amo-notes.test.ts` checks it, with AMO's limit of 3000 characters and the Markdown AMO keeps.

```markdown
IntactWarden 1.2.3 does one thing better.

**New**

- **A feature's name**: what it does for you, in a sentence or two.

**Changed**

- What works differently now.

**Fixed**

- What no longer goes wrong.

**Updating from 1.2.2**

- What you need to do, if anything.

Apart from AMO's signature, every file of this package is byte-identical to the GitHub release
v1.2.3: https://github.com/phawrylak/IntactWarden/releases/tag/v1.2.3
```

Each paragraph and item is one line in the file (the example wraps the last one only to fit here),
and a blank line separates a section's bold line from its list, as some Markdown readers need.
The notes of 1.0.1 are kept as AMO shows them.

## Screenshots

Each screenshot is a 1280 × 800 PNG with 8-bit RGB or RGBA colour, the size AMO recommends, and
shows the real interface with nothing drawn on top. AMO re-encodes an upload but keeps its pixels,
so `amo:listing` matches screenshots by their decoded pixels: one already on AMO stays and only its
caption or position changes; a new or changed file is uploaded and captioned, and the screenshot it
replaces is deleted afterwards. To replace a screenshot, replace its file; to reorder, reorder
`screenshots.json`.

AMO processes a new screenshot in the background, and `amo:listing` refuses to run until it has.
If a screenshot stays unprocessed for more than an hour, AMO has failed to process it: delete that
screenshot on AMO's website and run `amo:listing` again.

AMO allows an account 10 changes an hour and 24 a day, `publish:amo`'s included, and each new
screenshot takes three: the upload, its caption and the deletion of the one it replaces. A larger update stops part way, never
between an upload and its caption; run the same command again an hour later to finish it.
