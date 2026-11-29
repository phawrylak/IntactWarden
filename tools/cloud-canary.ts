/**
 * The cloud canary (`node tools/cloud-canary.ts`, daily in .github/workflows/cloud-canary.yml).
 * The Bitwarden cloud publishes no build of its own: IntactWarden derives the files the cloud
 * changes from the self-hosted release (packages/core/src/derive/bitwarden-cloud-v1.ts). For
 * vault.bitwarden.com and vault.bitwarden.eu this reads the version the vault serves, builds its
 * cloud core from that bitwarden/clients release with the builders deep verify uses, and checks
 * the live documents and the files they load against it: matchTemplate for a template entry,
 * sha256 for an exact one. It fails when the builders refuse the release or a live file does not
 * match, so a change in Bitwarden's deployment is noticed before users see Build not verified or
 * Mismatch. Nothing it produces reaches the extension.
 *
 * GitHub REST requests carry GITHUB_TOKEN when it is set (in CI, the workflow's token). Behind an
 * HTTPS proxy, run Node with NODE_USE_ENV_PROXY=1. Exit status: 0 every file matches, 1 otherwise.
 */

import {realpathSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {BuildError, type AssetPlan, type BuilderVariant} from '@intactwarden/builders/api.ts';
import {createCoreBuilder} from '@intactwarden/builders/coreBuilder.ts';
import {sha256Hex} from '@intactwarden/core/hash/sha256.ts';
import {fileIndexOf} from '@intactwarden/core/routing/fileIndex.ts';
import {isTemplateEntry, type CoreManifest} from '@intactwarden/core/schema/manifest.ts';
import {matchTemplate} from '@intactwarden/core/template/match.ts';

/** The cloud vaults and the variant whose core each one's pages bind to. */
export const CLOUDS: readonly {readonly origin: string; readonly variant: BuilderVariant}[] = [
  {origin: 'https://vault.bitwarden.com', variant: 'cloud-us'},
  {origin: 'https://vault.bitwarden.eu', variant: 'cloud-eu'},
];

/** The documents the cloud derivation changes. */
export const DOCUMENTS: readonly string[] = [
  '/',
  '/duo-redirect-connector.html',
  '/webauthn-fallback-connector.html',
];

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';
const MAX_ASSET_BYTES = 256 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const ASSET_TIMEOUT_MS = 10 * 60_000;

const VERSION = /^[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const GIT_SHA1 = /^[0-9a-f]{40}$/;

/** A check that failed, with a message for the maintainer. */
export class CanaryError extends Error {
  override name = 'CanaryError';
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

function parseJson(bytes: Uint8Array, what: string): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  } catch {
    throw new CanaryError(`${what}: not UTF-8 JSON`);
  }
}

/** The "x.y.z" version of a vault's /version.json. */
export function parseVersion(bytes: Uint8Array): string {
  const raw = parseJson(bytes, '/version.json');
  const version = isRecord(raw) ? raw['version'] : undefined;
  if (typeof version !== 'string' || !VERSION.test(version)) {
    throw new CanaryError('/version.json names no x.y.z version');
  }
  return version;
}

export interface ReleaseAsset {
  readonly id: number;
  readonly size: number;
  /** GitHub's listed digest, lowercase hex. */
  readonly sha256: string;
}

/** The plan's asset in a GitHub release JSON object: published, one asset of that name, a digest. */
export function releaseAsset(
  raw: unknown,
  plan: Pick<AssetPlan, 'tag' | 'assetName'>,
): ReleaseAsset {
  if (!isRecord(raw) || raw['tag_name'] !== plan.tag || raw['draft'] !== false) {
    throw new CanaryError(`GitHub has no published release ${plan.tag}`);
  }
  const assets = Array.isArray(raw['assets']) ? raw['assets'] : [];
  const named = assets.filter(a => isRecord(a) && a['name'] === plan.assetName);
  if (named.length !== 1) {
    throw new CanaryError(`release ${plan.tag} has no single asset ${plan.assetName}`);
  }
  const {id, size, digest} = named[0] as Record<string, unknown>;
  const sha256 = typeof digest === 'string' && digest.startsWith('sha256:') ? digest.slice(7) : '';
  if (
    typeof id !== 'number' ||
    !Number.isSafeInteger(id) ||
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > MAX_ASSET_BYTES ||
    !SHA256.test(sha256)
  ) {
    throw new CanaryError(`release ${plan.tag}: ${plan.assetName} lists no id, size or sha256`);
  }
  return {id, size, sha256};
}

/** The object a GitHub ref or annotated tag JSON object points to. */
export function gitObject(raw: unknown): {readonly type: string; readonly sha: string} {
  const object = isRecord(raw) ? raw['object'] : undefined;
  if (!isRecord(object)) throw new CanaryError('GitHub answered with no git object');
  const {type, sha} = object;
  if (typeof type !== 'string' || typeof sha !== 'string' || !GIT_SHA1.test(sha)) {
    throw new CanaryError('GitHub answered with no git object');
  }
  return {type, sha};
}

/** The core path of a request path: a directory is its index.html. */
const fileKey = (path: string): string => (path.endsWith('/') ? `${path}index.html` : path);

/**
 * The same-origin files a document loads by `src` or `href` (scripts, stylesheets, icons, the web
 * app manifest), as core paths, sorted; `pageUrl` resolves relative references.
 */
export function linkedPaths(html: Uint8Array, pageUrl: string): string[] {
  const page = new URL(pageUrl);
  const text = new TextDecoder('latin1').decode(html);
  const paths = new Set<string>();
  for (const m of text.matchAll(/\s(?:src|href)="([^"]*)"/g)) {
    const url = new URL(m[1]!, page);
    if (url.origin === page.origin && url.pathname !== page.pathname) {
      paths.add(fileKey(url.pathname));
    }
  }
  paths.delete(fileKey(page.pathname));
  return [...paths].sort();
}

/**
 * Checks each file (core path → bytes) against the core, as the extension would: a template entry
 * with matchTemplate (slots in the path bound), an exact entry by sha256. One line per problem.
 */
export async function checkFiles(
  core: CoreManifest,
  files: ReadonlyMap<string, Uint8Array>,
): Promise<string[]> {
  const index = fileIndexOf(core.files);
  const problems: string[] = [];
  for (const [path, bytes] of files) {
    const match = index.lookup(path);
    const entry = match === null ? undefined : core.files[match.key];
    if (match === null || entry === undefined) {
      problems.push(`${path}: not in the release`);
    } else if (isTemplateEntry(entry)) {
      const r = await matchTemplate(entry.template, bytes, match.bound);
      if (!r.ok) problems.push(`${path}: does not match ${match.key} (${r.reason})`);
    } else {
      const digest = await sha256Hex(bytes);
      if (digest !== entry.sha256) {
        problems.push(`${path}: sha256 ${digest}, the release has ${entry.sha256}`);
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Network

export interface CanaryDeps {
  readonly fetch: typeof fetch;
  /** Token for the GitHub REST API, or undefined for anonymous requests. */
  readonly token: string | undefined;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

async function get(
  deps: CanaryDeps,
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = TIMEOUT_MS,
): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await deps.fetch(url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new CanaryError(`GET ${url}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    void res.body?.cancel().catch(() => undefined);
    throw new CanaryError(`GET ${url}: HTTP ${res.status}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

function github(
  deps: CanaryDeps,
  path: string,
  accept = 'application/vnd.github+json',
  timeoutMs = TIMEOUT_MS,
): Promise<Uint8Array> {
  const headers: Record<string, string> = {Accept: accept, 'X-GitHub-Api-Version': '2022-11-28'};
  if (deps.token !== undefined && deps.token !== '')
    headers['Authorization'] = `Bearer ${deps.token}`;
  return get(deps, `${API}${path}`, headers, timeoutMs);
}

/** A release as deep verify reads it from GitHub: tag commit, asset bytes, config files. */
interface Release {
  readonly plan: AssetPlan;
  readonly commit: string;
  readonly tagObject: string | undefined;
  readonly asset: ReleaseAsset & {readonly bytes: Uint8Array};
  readonly configs: Readonly<Record<string, Uint8Array>>;
}

const builder = createCoreBuilder();

async function fetchRelease(deps: CanaryDeps, version: string): Promise<Release> {
  // Both cloud variants plan the same asset and config files.
  const plan = builder.plan('bitwarden-web', 'cloud-us', version);
  const repo = `/repositories/${plan.repoId}`;
  const tag = encodeURIComponent(plan.tag);
  const asset = releaseAsset(
    parseJson(await github(deps, `${repo}/releases/tags/${tag}`), 'release'),
    plan,
  );
  let object = gitObject(parseJson(await github(deps, `${repo}/git/ref/tags/${tag}`), 'tag ref'));
  let tagObject: string | undefined;
  for (let depth = 0; object.type === 'tag'; depth++) {
    if (depth === 4) throw new CanaryError(`tag ${plan.tag}: too many nested tags`);
    tagObject ??= object.sha;
    object = gitObject(parseJson(await github(deps, `${repo}/git/tags/${object.sha}`), 'tag'));
  }
  if (object.type !== 'commit') throw new CanaryError(`tag ${plan.tag} names no commit`);
  const bytes = await github(
    deps,
    `${repo}/releases/assets/${asset.id}`,
    'application/octet-stream',
    ASSET_TIMEOUT_MS,
  );
  if (bytes.length !== asset.size || (await sha256Hex(bytes)) !== asset.sha256) {
    throw new CanaryError(`${plan.assetName}: the download differs from GitHub's size or digest`);
  }
  const configs: Record<string, Uint8Array> = {};
  for (const path of plan.configPaths) {
    configs[path] = await get(deps, `${RAW}/${plan.repo}/${object.sha}/${path}`);
  }
  return {plan, commit: object.sha, tagObject, asset: {...asset, bytes}, configs};
}

async function buildCore(variant: BuilderVariant, release: Release): Promise<CoreManifest> {
  const {plan, asset} = release;
  try {
    const built = await builder.build({
      app: 'bitwarden-web',
      variant,
      version: plan.version,
      release: {
        tag: plan.tag,
        commit: release.commit,
        ...(release.tagObject === undefined ? {} : {tagObject: release.tagObject}),
      },
      asset: {name: plan.assetName, sha256: asset.sha256, size: asset.size, bytes: asset.bytes},
      configs: release.configs,
    });
    return built.core;
  } catch (e) {
    if (e instanceof BuildError) {
      throw new CanaryError(
        `the builders refuse ${plan.tag} for ${variant} (${e.code}): ${e.message}`,
      );
    }
    throw e;
  }
}

/** Checks one cloud vault; returns its problems. */
async function checkCloud(
  deps: CanaryDeps,
  cloud: (typeof CLOUDS)[number],
  releases: Map<string, Promise<Release>>,
): Promise<string[]> {
  const versionJson = await get(deps, `${cloud.origin}/version.json`);
  const version = parseVersion(versionJson);
  let release = releases.get(version);
  if (release === undefined) {
    release = fetchRelease(deps, version);
    releases.set(version, release);
  }
  const core = await buildCore(cloud.variant, await release);
  const files = new Map<string, Uint8Array>([['/version.json', versionJson]]);
  for (const doc of DOCUMENTS) {
    const html = await get(deps, `${cloud.origin}${doc}`);
    files.set(fileKey(doc), html);
    for (const path of linkedPaths(html, `${cloud.origin}${doc}`)) {
      if (!files.has(path)) files.set(path, await get(deps, `${cloud.origin}${path}`));
    }
  }
  const problems = await checkFiles(core, files);
  deps.stdout(
    `${cloud.origin}: ${version}, ${files.size - problems.length} of ${files.size} files match ${core.build_id}\n`,
  );
  return problems;
}

/** Checks every cloud vault; returns the exit status. Never throws. */
export async function runCanary(deps: CanaryDeps): Promise<number> {
  const releases = new Map<string, Promise<Release>>();
  let status = 0;
  for (const cloud of CLOUDS) {
    let problems: string[];
    try {
      problems = await checkCloud(deps, cloud, releases);
    } catch (e) {
      const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      problems = [e instanceof CanaryError ? e.message : message];
    }
    for (const p of problems) deps.stderr(`${cloud.origin}: ${p}\n`);
    if (problems.length > 0) status = 1;
  }
  return status;
}

function isEntryPoint(): boolean {
  const script = process.argv[1];
  if (script === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(script)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = await runCanary({
    fetch,
    token: process.env['GITHUB_TOKEN'],
    stdout: t => void process.stdout.write(t),
    stderr: t => void process.stderr.write(t),
  });
}
