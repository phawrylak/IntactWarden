// The release notes in store/amo/versions/ as AMO and the GitHub release show them (README.md,
// "Writing release notes"): both languages, within AMO's limit, in the Markdown AMO keeps, and the
// two languages in the same shape.
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {droppedMarkdown} from './publish-amo.ts';

const DIR = join(import.meta.dirname, '..', 'store', 'amo', 'versions');
const versions = readdirSync(DIR).filter(v => /^\d+\.\d+\.\d+$/.test(v));

/** Section labels (a bold line) and list items, in order: the shape both languages share. */
const shape = (md: string): string[] =>
  md
    .split('\n')
    .filter(l => /^\*\*[^*]+\*\*$/.test(l) || /^- /.test(l))
    .map(l => (l.startsWith('- ') ? 'item' : 'section'));

describe('store/amo/versions', () => {
  it('has the notes of at least one version', () => {
    expect(versions.length).toBeGreaterThan(0);
  });

  for (const version of versions) {
    it(`${version}: release notes AMO and GitHub can show`, () => {
      const read = (name: string): string => readFileSync(join(DIR, version, name), 'utf8').trim();
      const en = read('release-notes.en-US.md');
      const pl = read('release-notes.pl.md');
      expect(read('reviewer-notes.txt')).not.toBe('');
      for (const [name, md] of [
        ['release-notes.en-US.md', en],
        ['release-notes.pl.md', pl],
      ] as const) {
        expect(md, name).not.toBe('');
        expect(md.length, `${name}: AMO's limit`).toBeLessThanOrEqual(3000);
        expect(droppedMarkdown(md), `${name}: Markdown AMO removes`).toBeNull();
        // The link to this version's GitHub release is a paragraph of its own (the GitHub release
        // leaves it out of its notes).
        const self = `https://github.com/phawrylak/IntactWarden/releases/tag/v${version}`;
        const paragraphs = md.split(/\n{2,}/);
        expect(
          paragraphs.filter(p => p.includes(self)),
          `${name}: link to the release`,
        ).toEqual([paragraphs.at(-1)]);
      }
      expect(shape(pl), 'the same sections and items in both languages').toEqual(shape(en));
    });
  }
});
