/**
 * The repository-hardening rules of docs/release.md as exact expectations on the five
 * GitHub Actions workflows. The tables below are the reviewed policy: a change to permissions,
 * triggers, actions or the release steps must change them in the same commit.
 */
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {parse} from 'yaml';
import {readLock} from './e2e/browsers.ts';

const DIR = fileURLToPath(new URL('../.github/workflows/', import.meta.url));

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}
type Job = Record<string, unknown> & {steps: Step[]};

/** The only actions a workflow may use, by full commit SHA (the tag is in the workflow's comment). */
const ACTIONS = new Set([
  'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
  'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
  'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9',
  'actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333',
  'actions/attest-build-provenance@4d101475d8b20a2381f78447822ac1eab6504dd8',
]);

/** Each workflow's whole `on:` value. No pull_request_target, no dispatch inputs. */
const TRIGGERS: Record<string, unknown> = {
  'amo-listing.yml': {workflow_dispatch: null},
  'ci.yml': {push: {branches: ['main']}, pull_request: {branches: ['main']}},
  'cloud-canary.yml': {schedule: [{cron: '47 6 * * *'}], workflow_dispatch: null},
  'release-extension.yml': {push: {tags: ['v*']}},
  'store-diff.yml': {schedule: [{cron: '23 5 * * *'}], workflow_dispatch: null},
};

/** Job permissions other than `contents: read`, keyed `<file>/<job>`. */
const PERMISSIONS: Record<string, unknown> = {
  'release-extension.yml/attest': {contents: 'read', 'id-token': 'write', attestations: 'write'},
  'release-extension.yml/publish': {contents: 'write'},
  'release-extension.yml/amo': {contents: 'read', attestations: 'read'},
};

/** The only jobs with a deployment environment, whose secrets only they can read. */
const ENVIRONMENTS: Record<string, string> = {
  'amo-listing.yml/listing': 'amo',
  'release-extension.yml/amo': 'amo',
};

/** The AMO API key, as the two steps below read it. */
const AMO_KEY = {
  WEB_EXT_API_KEY: '${{ secrets.AMO_API_KEY }}',
  WEB_EXT_API_SECRET: '${{ secrets.AMO_API_SECRET }}',
};

/** The step of the release's amo job that submits the published release. */
const AMO_SUBMIT = {
  name: 'Submit the published release to AMO',
  env: {GH_TOKEN: '${{ github.token }}', ...AMO_KEY},
  // node itself, not npm run: npm puts node_modules/.bin first on PATH, where a dependency's
  // command could stand in for node, git, gh or gpg.
  run: 'node tools/publish-amo.ts "$GITHUB_REF_NAME"',
};

/** The step of amo-listing.yml that updates the listing, again after AMO's hourly limit. */
const AMO_LISTING = {
  name: 'Update the AMO listing',
  env: AMO_KEY,
  run: [
    'for attempt in 1 2 3; do',
    '  code=0',
    '  node tools/amo-listing.ts "$GITHUB_REF_NAME" || code=$?',
    '  if [ "$code" -ne 3 ] || [ "$attempt" -eq 3 ]; then',
    '    exit "$code"',
    '  fi',
    `  echo "AMO's hourly limit: the rest follows in an hour"`,
    '  sleep 3660',
    'done',
    '',
  ].join('\n'),
};

/**
 * The only secrets any workflow reads: the AMO API key, in the last step of these jobs (each
 * exactly once), keyed by file.
 */
const SECRET_STEPS: Record<string, {readonly job: string; readonly step: unknown}> = {
  'amo-listing.yml': {job: 'listing', step: AMO_LISTING},
  'release-extension.yml': {job: 'amo', step: AMO_SUBMIT},
};

/** Where a parsed value (key or string) mentions secrets, as `jobs.amo.steps[5].env.X`. */
function secretRefs(value: unknown, at = ''): string[] {
  if (typeof value === 'string') return /\bsecrets\b/i.test(value) ? [at] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => secretRefs(v, `${at}[${i}]`));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => [
    ...(/\bsecrets\b/i.test(k) ? [`${at}.${k}`] : []),
    ...secretRefs(v, at === '' ? k : `${at}.${k}`),
  ]);
}

/** The key's import, as in the build job's tag step. */
const KEY_IMPORT =
  'curl -fsS "https://keys.openpgp.org/vks/v1/by-fingerprint/$RELEASE_KEY_FPR" |\n  gpg --batch --import\n';

/**
 * The conditions of the release's tag step. Each one stands in `if <condition>; then`, followed by
 * one message line and `exit 1`.
 */
const TAG_REFUSALS: readonly string[] = [
  '! [[ "$GITHUB_REF_NAME" =~ ^v([0-9]+\\.[0-9]+\\.[0-9]+)$ ]]',
  '[ "$ref_type" != tag ] || ! [[ "$tag_object" =~ ^[0-9a-f]{40}$ ]]',
  // Fails closed while the fingerprint of the release key is not set.
  '! [[ "$RELEASE_KEY_FPR" =~ ^[0-9A-F]{40}$ ]]',
  '! signature="$(git verify-tag --raw "$tag_object" 2>&1)"',
  '! grep -Eq "^\\[GNUPG:\\] VALIDSIG .* $RELEASE_KEY_FPR\\$" <<<"$signature"',
  '[ "$target" != "$commit" ]',
  '! [[ "$main_sha" =~ ^[0-9a-f]{40}$ ]]',
  `[ "$on_main" != 'identical 0' ] && [ "$on_main" != 'behind 0' ]`,
  '[ "$package_version" != "$version" ]',
];

/** `text` as a regular-expression source that matches it literally. */
const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The release: a signed tag on main, provenance, the published release, then AMO. */
function checkRelease(jobs: Record<string, Job>): void {
  expect(Object.keys(jobs), 'release jobs').toEqual(['build', 'attest', 'publish', 'amo']);
  expect(jobs['build']!['if'], 'release: repository guard').toBe(
    "github.repository == 'phawrylak/IntactWarden'",
  );
  const tag = jobs['build']!.steps.find(s => s.run?.includes('git verify-tag --raw'));
  for (const condition of TAG_REFUSALS) {
    expect(tag?.run, `release: tag step refuses on ${condition}`).toMatch(
      new RegExp(`if ${literal(condition)}; then\\n[^\\n]*\\n\\s*exit 1\\n`),
    );
  }
  expect(tag?.run, 'release: tag on main').toContain('repos/$REPO/compare/$main_sha...$commit');
  expect(tag?.run, 'release: the key is the pinned one').toContain(KEY_IMPORT);
  const provenance = jobs['attest']!.steps.find(s =>
    s.uses?.startsWith('actions/attest-build-provenance@'),
  );
  expect(String(provenance?.with?.['subject-path']), 'release: attested zip').toContain(
    '-firefox.zip',
  );
  // The profiles are typed constants checked by tsc and a unit test, not at build time.
  const runs = jobs['build']!.steps.map(s => s.run ?? '');
  const build = runs.indexOf('npm run build:ext');
  expect(runs.indexOf('npm run typecheck'), 'release: typecheck before build').toBeGreaterThan(-1);
  expect(runs.indexOf('npm run typecheck'), 'release: typecheck before build').toBeLessThan(build);
  expect(runs.indexOf('npm test -- packages/profiles'), 'release: profile test').toBeGreaterThan(
    -1,
  );
  expect(runs.indexOf('npm test -- packages/profiles'), 'release: profile test').toBeLessThan(
    build,
  );
  // The package is built twice from scratch and the two outputs are compared.
  const again = runs.indexOf(
    'mv extension/dist "$RUNNER_TEMP/dist-first"\nnpm run build:ext\nnpm run package:ext\n',
  );
  const compare = runs.indexOf('diff -r "$RUNNER_TEMP/dist-first" extension/dist');
  expect(again, 'release: second build').toBeGreaterThan(runs.indexOf('npm run package:ext'));
  expect(compare, 'release: the two builds are compared').toBeGreaterThan(again);
  const publish = jobs['publish']!.steps.at(-1)!.run ?? '';
  expect(publish, 'release: checksums before the release').toMatch(
    /sha256sum --check --strict SHA256SUMS\n\s*gh release create /,
  );
  expect(publish, 'release: published, not a draft').not.toMatch(/--draft\b/);
  expect(publish, 'release: the notes written at the tag').toMatch(
    /^\s*--notes-file release-notes\.md \\$/m,
  );
  const notes = runs.find(r => r.includes('release-notes.en-US.md')) ?? '';
  expect(notes, 'release: the AMO release notes are required').toMatch(
    /if ! \[ -s "\$notes" \]; then\n[^\n]*\n\s*exit 1\n/,
  );
  expect(notes, 'release: notes written into the release files').toContain(
    '> "$RUNNER_TEMP/release/release-notes.md"',
  );
  expect(publish, 'release: only an existing tag').toMatch(/^\s*--verify-tag \\$/m);
  expect(jobs['attest']!['needs'], 'release: attest after build').toBe('build');
  expect(jobs['publish']!['needs'], 'release: publish after attest').toEqual(['build', 'attest']);
  // AMO gets the published release, checked again by publish-amo; only its last step has the key.
  const amo = jobs['amo']!;
  expect(amo['needs'], 'release: AMO after the GitHub release').toBe('publish');
  expect(amo.steps.at(-1), 'release: the AMO submission').toEqual(AMO_SUBMIT);
  const amoRuns = amo.steps.map(s => s.run ?? '');
  expect(amoRuns, 'release: AMO, the pinned release key').toContain(KEY_IMPORT);
  expect(amoRuns.indexOf(KEY_IMPORT), 'release: AMO, the key before the submission').toBeLessThan(
    amoRuns.length - 1,
  );
}

/** Throws on the first broken rule. */
function check(file: string, source: string): void {
  // YAML 1.2; a duplicate key, a second document, an alias or a syntax error throws.
  const workflow = parse(source, {merge: false, maxAliasCount: 0});
  expect(workflow.permissions, `${file}: top-level permissions`).toEqual({});
  expect(workflow.on, `${file}: triggers`).toEqual(TRIGGERS[file]);
  // No secret is referenced but the AMO API key, in the last step of the jobs SECRET_STEPS names;
  // the token is `github.token`.
  const keyed = SECRET_STEPS[file];
  let rest = source;
  let at: string | null = null;
  if (keyed !== undefined) {
    const steps = (workflow.jobs[keyed.job] as Job).steps;
    expect(steps.at(-1), `${file}: the step with the AMO key`).toEqual(keyed.step);
    at = `jobs.${keyed.job}.steps[${steps.length - 1}].env`;
    for (const [name, value] of Object.entries(AMO_KEY)) {
      rest = rest.replace(`\n          ${name}: ${value}\n`, '\n');
    }
  }
  expect(rest, `${file}: secrets`).not.toMatch(/\bsecrets\b/i);
  // The same on the parsed values, which an escape such as \x65 in a quoted string can hide.
  expect(secretRefs(workflow), `${file}: secrets (parsed)`).toEqual(
    at === null ? [] : Object.keys(AMO_KEY).map(name => `${at}.${name}`),
  );
  // No npm configuration through the environment (npm_config_ignore_scripts=false and the like).
  expect(source, `${file}: npm_config`).not.toMatch(/npm_config_/i);
  if (file !== 'ci.yml') {
    const concurrency = workflow.concurrency ?? workflow.jobs['store-diff'].concurrency;
    expect(concurrency['cancel-in-progress'], `${file}: concurrency`).toBe(false);
  }
  if (file === 'ci.yml') {
    // The package is built twice from scratch and the two outputs are compared.
    const runs = (workflow.jobs.extension as Job).steps.map(s => s.run ?? '').join('\n');
    expect(runs, 'ci: the two builds are compared').toContain(
      'diff -r "$RUNNER_TEMP/dist-first" extension/dist\n',
    );
  }
  if (file === 'amo-listing.yml') {
    expect(workflow.jobs.listing['if'], 'listing: repository guard').toBe(
      "github.repository == 'phawrylak/IntactWarden'",
    );
  }
  if (file === 'release-extension.yml') {
    expect(workflow.env.RELEASE_KEY_FPR, 'release: key fingerprint').toMatch(/^(?:[0-9A-F]{40})?$/);
    checkRelease(workflow.jobs);
  }
  for (const [id, job] of Object.entries<Job>(workflow.jobs)) {
    const key = `${file}/${id}`;
    expect(job.permissions, `${key}: permissions`).toEqual(PERMISSIONS[key] ?? {contents: 'read'});
    expect(job['runs-on'], `${key}: runner`).toMatch(/^ubuntu-(latest|\d\d\.\d\d)$/);
    const timeout = job['timeout-minutes'];
    expect(
      Number.isInteger(timeout) && (timeout as number) >= 1 && (timeout as number) <= 360,
      `${key}: timeout-minutes is a whole number from 1 to 360`,
    ).toBe(true);
    for (const keyword of ['uses', 'container', 'services', 'secrets']) {
      expect(job[keyword], `${key}: ${keyword}`).toBeUndefined();
    }
    expect(job['environment'], `${key}: environment`).toBe(ENVIRONMENTS[key]);
    job.steps.forEach((step, index) => {
      const where = `${key}:steps[${index}]`;
      if (step.uses !== undefined) {
        expect(ACTIONS.has(step.uses), `${where}: ${step.uses} is not a reviewed pin`).toBe(true);
        if (step.uses.startsWith('actions/checkout@')) {
          expect(step.with, where).toEqual({'persist-credentials': false});
        }
        if (step.uses.startsWith('actions/setup-node@')) {
          expect(Object.keys(step.with ?? {}), where).toEqual([
            'node-version',
            'package-manager-cache',
          ]);
          expect(step.with?.['package-manager-cache'], where).toBe(false);
        }
      }
      if (step.run !== undefined) {
        expect(step.run, `${where}: expression in run`).not.toContain('${{');
        // npm runs only `ci --ignore-scripts`, `run <script>` and `test`; no other package manager,
        // and nothing turns lifecycle scripts back on (`--ignore-scripts=false`,
        // `--no-ignore-scripts`).
        expect(step.run, where).not.toMatch(
          /\bnpm\b(?! (ci --ignore-scripts(?=\s|$)|run [a-z]|test\b))/,
        );
        expect(step.run, where).not.toMatch(/ignore-scripts=|no-ignore-scripts/);
        expect(step.run, where).not.toMatch(/\b(npx|yarn|pnpm|bunx?)\b/);
      }
    });
  }
}

const files = readdirSync(DIR).sort();
const read = (file: string): string => readFileSync(DIR + file, 'utf8');

describe('the workflows', () => {
  it('are exactly the planned five', () => {
    expect(files).toEqual(Object.keys(TRIGGERS));
  });

  it('runs the e2e job on exactly the Firefox versions pinned in browsers.lock.json', () => {
    const ci = parse(read('ci.yml'));
    expect(ci.jobs.e2e.strategy.matrix.firefox).toEqual(readLock().firefox.map(f => f.version));
  });

  it.each(files)('%s follows the hardening rules', file => {
    check(file, read(file));
  });

  // One mutation per rule, so a rule that stops firing is noticed.
  it.each([
    ['ci.yml', 'permissions: {}', 'permissions: read-all'],
    ['ci.yml', '      contents: read\n', '      contents: write\n'],
    ['ci.yml', '  pull_request:', '  pull_request_target:'],
    ['ci.yml', '@3d3c42e5aac5ba805825da76410c181273ba90b1', '@v7'],
    ['ci.yml', '          persist-credentials: false\n', ''],
    ['ci.yml', 'package-manager-cache: false', 'package-manager-cache: true'],
    ['ci.yml', 'run: npm ci --ignore-scripts', 'run: npm ci'],
    ['ci.yml', 'run: npm ci --ignore-scripts', 'run: npm ci --ignore-scripts=false'],
    ['ci.yml', 'run: npm ci --ignore-scripts', 'run: npm ci --ignore-scripts --no-ignore-scripts'],
    [
      'ci.yml',
      'run: npm ci --ignore-scripts',
      'run: npm ci --ignore-scripts\n        env:\n          npm_config_ignore_scripts: false',
    ],
    ['ci.yml', 'run: npm run lint', 'run: npm rebuild'],
    ['ci.yml', 'run: npm run lint', 'run: npx eslint .'],
    ['ci.yml', 'run: npm run lint', 'run: echo ${{ github.head_ref }}'],
    ['ci.yml', 'runs-on: ubuntu-latest', 'runs-on: self-hosted'],
    ['ci.yml', '    timeout-minutes: 20\n', ''],
    ['ci.yml', '    timeout-minutes: 20\n', '    timeout-minutes: 0\n'],
    ['ci.yml', '    timeout-minutes: 20\n', '    timeout-minutes: -5\n'],
    ['ci.yml', '    timeout-minutes: 20\n', '    timeout-minutes: 0.5\n'],
    ['ci.yml', '    timeout-minutes: 20\n', '    timeout-minutes: 361\n'],
    ['ci.yml', '    timeout-minutes: 20\n', '    timeout-minutes: 20\n    environment: store\n'],
    ['ci.yml', '          diff -r', '          echo'],
    ['store-diff.yml', '${{ github.token }}', '${{ toJSON(secrets) }}'],
    ['store-diff.yml', 'cancel-in-progress: false', 'cancel-in-progress: true'],
    ['cloud-canary.yml', 'cancel-in-progress: false', 'cancel-in-progress: true'],
    ['cloud-canary.yml', '      contents: read\n', '      contents: write\n'],
    [
      'release-extension.yml',
      '      contents: write\n',
      '      contents: write\n      id-token: write\n',
    ],
    ['release-extension.yml', "    if: github.repository == 'phawrylak/IntactWarden'\n", ''],
    ...TAG_REFUSALS.map(c => ['release-extension.yml', `if ${c}; then`, 'if false; then']),
    ['release-extension.yml', 'by-fingerprint/$RELEASE_KEY_FPR"', 'by-email/release@example.org"'],
    ['release-extension.yml', '  RELEASE_KEY_FPR: ', '  RELEASE_KEY_FPR: x'],
    ['release-extension.yml', 'run: npm test -- packages/profiles\n', 'run: echo skipped\n'],
    [
      'release-extension.yml',
      'mv extension/dist "$RUNNER_TEMP/dist-first"\n',
      'cp -r extension/dist "$RUNNER_TEMP/dist-first"\n',
    ],
    ['release-extension.yml', 'run: diff -r', 'run: echo'],
    [
      'release-extension.yml',
      '          sha256sum --check --strict SHA256SUMS\n          gh',
      '          gh',
    ],
    [
      'release-extension.yml',
      '            --verify-tag \\\n',
      '            --verify-tag \\\n            --draft \\\n',
    ],
    ['release-extension.yml', '--notes-file release-notes.md', '--notes "IntactWarden"'],
    ['release-extension.yml', 'if ! [ -s "$notes" ]; then', 'if false; then'],
    ['release-extension.yml', '            --verify-tag \\\n', ''],
    ['release-extension.yml', '    needs: [build, attest]\n', '    needs: build\n'],
    ['release-extension.yml', '-firefox.zip\n            ${{', '-other.zip\n            ${{'],
    ['release-extension.yml', '    environment: amo\n', ''],
    ['release-extension.yml', '    environment: amo\n', '    environment: production\n'],
    ['release-extension.yml', '    needs: publish\n', '    needs: build\n'],
    [
      'release-extension.yml',
      '      contents: read\n      attestations: read\n',
      '      contents: write\n      attestations: read\n',
    ],
    ['release-extension.yml', 'secrets.AMO_API_SECRET', 'secrets.OTHER_SECRET'],
    ['release-extension.yml', 'run: node tools/publish-amo.ts "$GITHUB_REF_NAME"', 'run: env'],
    [
      'release-extension.yml',
      'run: npm ci --ignore-scripts\n      - name: Import the release key\n',
      'run: npm ci --ignore-scripts\n        env:\n          WEB_EXT_API_KEY: ${{ secrets.AMO_API_KEY }}\n      - name: Import the release key\n',
    ],
    [
      'release-extension.yml',
      '      - name: Import the release key\n        run: |\n          curl -fsS "https://keys.openpgp.org/vks/v1/by-fingerprint/$RELEASE_KEY_FPR" |\n            gpg --batch --import\n',
      '      - name: Import the release key\n        run: gpg --batch --import key.asc\n',
    ],
    [
      'release-extension.yml',
      'run: npm ci --ignore-scripts\n      - name: Import the release key\n',
      'run: npm ci --ignore-scripts\n        env:\n          K: "${{ s\\x65crets.AMO_API_KEY }}"\n      - name: Import the release key\n',
    ],
    ['release-extension.yml', 'run: node tools/publish-amo.ts', 'run: npm run publish:amo --'],
    ['amo-listing.yml', '    environment: amo\n', ''],
    ['amo-listing.yml', '  workflow_dispatch:\n', '  push:\n    branches: [main]\n'],
    ['amo-listing.yml', 'cancel-in-progress: false', 'cancel-in-progress: true'],
    ['amo-listing.yml', "    if: github.repository == 'phawrylak/IntactWarden'\n", ''],
    ['amo-listing.yml', '"$code" -ne 3', '"$code" -ne 1'],
    ['amo-listing.yml', 'node tools/amo-listing.ts', 'npm run amo:listing --'],
    [
      'amo-listing.yml',
      'run: npm ci --ignore-scripts\n',
      'run: npm ci --ignore-scripts\n        env:\n          WEB_EXT_API_KEY: ${{ secrets.AMO_API_KEY }}\n',
    ],
  ])('%s: replacing %j with %j is refused', (file, from, to) => {
    expect(read(file)).toContain(from);
    expect(() => check(file, read(file).replace(from, to))).toThrow();
  });

  it('refuses the AMO key handed to the whole amo job through a YAML alias', () => {
    const source = read('release-extension.yml');
    const from = '        env:\n          GH_TOKEN: ${{ github.token }}\n          WEB_EXT_API_KEY';
    expect(source).toContain(from);
    const aliased = `${source.replace(from, from.replace('env:', 'env: &amo'))}    env: *amo\n`;
    expect(() => check('release-extension.yml', aliased)).toThrow(/Alias/);
  });
});
