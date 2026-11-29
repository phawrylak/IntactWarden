import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {readLock} from './browsers.ts';

describe('browsers.lock.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iw-browsers-'));
  const gd = {version: '0.37.1', sha256: 'a'.repeat(64)};
  const lock = (firefox: unknown): string => {
    const path = join(dir, 'lock.json');
    writeFileSync(path, JSON.stringify({firefox, geckodriver: gd}));
    return path;
  };

  it('accepts a release, an ESR and a beta', () => {
    const firefox = ['160.0', '160.0.1', '153.7.0esr', '162.0b3', '162.0b12'].map(version => ({
      version,
      sha256: 'a'.repeat(64),
    }));
    expect(readLock(lock(firefox)).firefox).toEqual(firefox);
  });

  it('refuses an entry without a digest, `latest`, a path and other spellings', () => {
    for (const firefox of [
      [{version: '160.0'}],
      [{version: '162.0b', sha256: 'a'.repeat(64)}],
      [{version: '162.0beta3', sha256: 'a'.repeat(64)}],
      [{version: '162.0b3esr', sha256: 'a'.repeat(64)}],
      [{version: '162.0a1', sha256: 'a'.repeat(64)}],
      [{version: 'latest', sha256: 'a'.repeat(64)}],
      [{version: '../160.0', sha256: 'a'.repeat(64)}],
      [],
    ]) {
      expect(() => readLock(lock(firefox)), JSON.stringify(firefox)).toThrow();
    }
  });
});
