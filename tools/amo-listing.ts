/**
 * amo-listing (docs/release.md, "Release checklist"): brings the AMO listing in line with
 * store/amo/ at a release tag, once AMO serves that version. The listing is shown to everyone at
 * once and is not tied to a version, so it changes only after AMO has approved the release that
 * it describes.
 *
 * Usage: see USAGE below (`npm run amo:listing -- --help`).
 *
 * What it sets, from the files at the tag (store/amo/README.md):
 * - the summary, the description and the developer comments, in English and Polish;
 * - the privacy policy (English);
 * - the screenshots, in the order and with the captions of screenshots.json. AMO keeps the pixels
 *   of a screenshot but not its file, so screenshots are matched by their decoded pixels: a
 *   screenshot already on AMO stays (its caption and position are corrected), a new one is
 *   uploaded and captioned at once, and one that store/amo no longer lists is deleted after an
 *   upload.
 * Then it reads the listing back and checks every field.
 *
 * With the AMO key, AMO returns the description, the developer comments and the privacy policy as
 * they were sent (show_source), so every text is compared as written, formatting included
 * (sameText below; the summary comes back HTML-escaped and the captions as sent). Without the key
 * (a dry run), AMO returns those three rendered, and they are compared by their words alone.
 *
 * AMO counts every write against one budget: 3 a minute, 10 an hour, 24 a day. Writes go out one
 * every 21 s, and a run stops before it would pass 10, never between an upload and its caption;
 * running it again an hour later finishes what is left.
 *
 * Only node: built-ins and the project's own modules; Node >= 22.18 runs this file directly.
 */

import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {inflateSync} from 'node:zlib';
import {AMO_API, amoToken} from './publish-amo.ts';

export const LISTING_DIR = 'store/amo';
export const LOCALES = ['en-US', 'pl'] as const;
export type Locale = (typeof LOCALES)[number];
export type Localized = Readonly<Record<Locale, string>>;

/** The add-on's listing fields that store/amo holds, with their files (one per locale). */
export const TEXT_FIELDS = [
  {field: 'summary', file: 'summary', ext: 'txt', max: 250},
  {field: 'description', file: 'description', ext: 'md', max: 15000},
  {field: 'developer_comments', file: 'developer-comments', ext: 'md', max: 3000},
] as const;
/** AMO's limits: a caption, and the privacy policy. */
const MAX_CAPTION = 280;
const MAX_PRIVACY = 150000;
export const PRIVACY_FILE = 'privacy-policy.en-US.md';
export const SCREENSHOTS_FILE = 'screenshots.json';
/** The size AMO recommends; AMO keeps the pixels of an image this size. */
export const SCREENSHOT_SIZE = {width: 1280, height: 800} as const;
const MAX_IMAGE = 4 * 1024 * 1024;

export const EXIT = Object.freeze({done: 0, refused: 1, usage: 2});

export const USAGE = `usage: npm run amo:listing -- [--dry-run] v<major>.<minor>.<patch>

Brings the AMO listing (summary, description, developer comments, privacy policy, screenshots) in
line with store/amo/ at the tag, once AMO serves that version, and checks the result.
--dry-run shows what would change and sends nothing. It needs no AMO key, but without the key
the description, developer comments and privacy policy are compared by their words, so a change
that only touches their formatting is not shown.
AMO allows 10 changes an hour: a larger update stops part way, and running the same command again
an hour later finishes it.
The AMO API key comes from WEB_EXT_API_KEY and WEB_EXT_API_SECRET, for example:
  bws run -- npm run amo:listing -- v1.0.2
`;

export interface Deps {
  /** The bytes of `path` at `rev` (git show), or null when the file is not there. */
  readAt(rev: string, path: string): Promise<Uint8Array | null>;
  /** The commit a tag points to, or null. */
  commitOf(tag: string): Promise<string | null>;
  fetch: typeof fetch;
  env: Readonly<Record<string, string | undefined>>;
  now(): number;
  sleep(ms: number): Promise<void>;
  stdout(text: string): void;
  stderr(text: string): void;
}

/** A check failed or AMO refused a change. */
export class Refusal extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

// ---------------------------------------------------------------------------------------------
// PNG pixels

/**
 * The SHA-256 of a PNG's decoded pixels (8-bit gray, gray with alpha, RGB or RGBA, not
 * interlaced), with its size. Gray counts as RGB with three equal values, and an image whose
 * pixels are all opaque counts as one without alpha: AMO's pngcrush stores an all-gray screenshot
 * as gray. Two files with the same pixels, however they are compressed, give the same hash.
 */
export function pngPixels(bytes: Uint8Array): {width: number; height: number; sha256: string} {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8 || sig.some((b, i) => bytes[i] !== b)) throw new Error('not a PNG');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let colorType = -1;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + length);
    if (data.length !== length) throw new Error('truncated PNG');
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      const [depth, color, , , interlace] = data.subarray(8, 13);
      if (
        depth !== 8 ||
        (color !== 0 && color !== 2 && color !== 4 && color !== 6) ||
        interlace !== 0
      )
        throw new Error('only 8-bit gray, RGB or RGBA PNGs without interlacing are supported');
      if (width === 0 || height === 0 || width * height > 16_000_000)
        throw new Error('PNG size out of range');
      colorType = color;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    at += 12 + length;
  }
  if (colorType < 0) throw new Error('PNG has no IHDR');
  // Gray, RGB, gray with alpha, RGBA.
  const channels = {0: 1, 2: 3, 4: 2, 6: 4}[colorType as 0 | 2 | 4 | 6];
  const stride = width * channels;
  // The limit stops a small file that inflates to gigabytes (Node throws a RangeError past it).
  const raw = inflateSync(Buffer.concat(idat), {maxOutputLength: (stride + 1) * height});
  if (raw.length !== (stride + 1) * height) throw new Error('PNG data has the wrong size');
  const px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = px.subarray(y * stride, (y + 1) * stride);
    const up = y > 0 ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels]! : 0;
      const b = up ? up[x]! : 0;
      const c = up && x >= channels ? up[x - channels]! : 0;
      let v: number;
      if (filter === 0) v = 0;
      else if (filter === 1) v = a;
      else if (filter === 2) v = b;
      else if (filter === 3) v = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else throw new Error(`unknown PNG filter ${filter}`);
      row[x] = (src[x]! + v) & 0xff;
    }
  }
  // Gray becomes RGB, gray with alpha RGBA.
  let ch = channels;
  let rgb = px;
  if (channels <= 2) {
    ch = channels + 2;
    rgb = new Uint8Array(width * height * ch);
    for (let i = 0, j = 0; i < px.length; i += channels, j += ch) {
      rgb.fill(px[i]!, j, j + 3);
      if (ch === 4) rgb[j + 3] = px[i + 1]!;
    }
  }
  if (ch === 4) {
    let opaque = true;
    for (let i = 3; i < rgb.length && opaque; i += 4) opaque = rgb[i] === 255;
    if (opaque) {
      const rgba = rgb;
      ch = 3;
      rgb = new Uint8Array(width * height * 3);
      for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) rgb.set(rgba.subarray(i, i + 3), j);
    }
  }
  const head = new TextEncoder().encode(`${width}x${height}:${ch}:`);
  const all = new Uint8Array(head.length + rgb.length);
  all.set(head);
  all.set(rgb, head.length);
  return {width, height, sha256: sha256(all)};
}

// ---------------------------------------------------------------------------------------------
// Text comparison

/** HTML with its character references decoded (AMO returns the summary HTML-escaped). */
function decodeEntities(html: string): string {
  return html.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi,
    (_m, d, h, n: string) =>
      d !== undefined
        ? String.fromCodePoint(Number(d))
        : h !== undefined
          ? String.fromCodePoint(parseInt(h, 16))
          : (
              {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '} as Record<
                string,
                string
              >
            )[n.toLowerCase()]!,
  );
}

/**
 * A text as plain words, for comparing what store/amo holds (Markdown) with what AMO returns
 * without the key (rendered HTML with wrapped links): markup, link targets, list markers and
 * spacing are dropped.
 */
export function normalise(text: string): string {
  return decodeEntities(
    text
      .replace(/<a\b[^>]*>(.*?)<\/a>/gis, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\*\*|__/g, '')
    .replace(/(^|\s)[-*](?=\s)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------------------------
// The listing at the tag

export interface Screenshot {
  readonly file: string;
  readonly caption: Localized;
  readonly bytes: Uint8Array;
  readonly pixels: string;
}

export interface Listing {
  readonly texts: Readonly<Record<(typeof TEXT_FIELDS)[number]['field'], Localized>>;
  readonly privacy: string;
  readonly screenshots: readonly Screenshot[];
}

function localized(v: unknown, what: string, max: number): Localized {
  if (!isRecord(v)) throw new Refusal(`${what} is not an object of locales`);
  const out: Record<string, string> = {};
  for (const l of LOCALES) {
    const s = v[l];
    if (typeof s !== 'string' || s.trim() === '') throw new Refusal(`${what} has no ${l} text`);
    if (s.trim().length > max)
      throw new Refusal(`${what} is longer than ${max} characters in ${l}`);
    out[l] = s.trim();
  }
  return out as Localized;
}

/**
 * Markdown that AMO removes together with its text, or null: AMO keeps only bold, italic, links,
 * lists, blockquotes and code, and drops a heading or an image whole (a horizontal rule has no
 * text to lose).
 */
function droppedMarkdown(md: string): string | null {
  if (/^ {0,3}#{1,6}(\s|$)/m.test(md)) return 'a heading';
  if (/^[^\n]*\S[^\n]*\n {0,3}(=+|-+) *$/m.test(md))
    return 'a heading (a line underlined with = or -)';
  if (md.includes('![')) return 'an image';
  return null;
}

export async function readListing(deps: Deps, rev: string): Promise<Listing> {
  const text = async (name: string): Promise<string> => {
    const bytes = await deps.readAt(rev, `${LISTING_DIR}/${name}`);
    if (bytes === null) throw new Refusal(`${LISTING_DIR}/${name} is missing at ${rev}`);
    const s = new TextDecoder('utf-8', {fatal: true}).decode(bytes).trim();
    if (s === '') throw new Refusal(`${LISTING_DIR}/${name} is empty`);
    const dropped = name.endsWith('.md') ? droppedMarkdown(s) : null;
    if (dropped !== null)
      throw new Refusal(
        `${LISTING_DIR}/${name} has ${dropped}, which AMO removes with its text (${LISTING_DIR}/README.md)`,
      );
    return s;
  };
  const texts: Record<string, Localized> = {};
  for (const f of TEXT_FIELDS) {
    const v: Record<string, string> = {};
    for (const l of LOCALES) {
      v[l] = await text(`${f.file}.${l}.${f.ext}`);
      if (v[l].length > f.max)
        throw new Refusal(`the ${l} ${f.field} is longer than ${f.max} characters`);
      if (f.field === 'summary' && /https?:\/\//.test(v[l]))
        throw new Refusal(`the ${l} summary has an address; AMO refuses addresses in a summary`);
    }
    texts[f.field] = v as Localized;
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(await text(SCREENSHOTS_FILE));
  } catch (e) {
    if (e instanceof Refusal) throw e;
    throw new Refusal(`${LISTING_DIR}/${SCREENSHOTS_FILE} is not valid JSON`);
  }
  const list = isRecord(manifest) ? manifest['screenshots'] : undefined;
  if (!Array.isArray(list) || list.length === 0)
    throw new Refusal(`${LISTING_DIR}/${SCREENSHOTS_FILE} lists no screenshots`);
  const screenshots: Screenshot[] = [];
  for (const [i, entry] of list.entries()) {
    const file = isRecord(entry) ? entry['file'] : undefined;
    if (typeof file !== 'string' || !/^screenshots\/[a-z0-9-]+\.png$/.test(file))
      throw new Refusal(`screenshot ${i + 1}: file must be screenshots/<name>.png`);
    const bytes = await deps.readAt(rev, `${LISTING_DIR}/${file}`);
    if (bytes === null) throw new Refusal(`${LISTING_DIR}/${file} is missing at ${rev}`);
    if (bytes.length > MAX_IMAGE) throw new Refusal(`${file} is larger than ${MAX_IMAGE} bytes`);
    let px;
    try {
      px = pngPixels(bytes);
    } catch (e) {
      throw new Refusal(`${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (px.width !== SCREENSHOT_SIZE.width || px.height !== SCREENSHOT_SIZE.height)
      throw new Refusal(`${file} is ${px.width}×${px.height}, not 1280×800`);
    if (screenshots.some(s => s.pixels === px.sha256))
      throw new Refusal(`${file} shows the same pixels as an earlier screenshot`);
    screenshots.push({
      file,
      caption: localized(
        isRecord(entry) ? entry['caption'] : undefined,
        `screenshot ${file}'s caption`,
        MAX_CAPTION,
      ),
      bytes,
      pixels: px.sha256,
    });
  }
  const privacy = await text(PRIVACY_FILE);
  if (privacy.length > MAX_PRIVACY)
    throw new Refusal(`the privacy policy is longer than ${MAX_PRIVACY} characters`);
  return {texts: texts as Listing['texts'], privacy, screenshots};
}

// ---------------------------------------------------------------------------------------------
// AMO

interface Preview {
  readonly id: number;
  readonly position: number;
  readonly caption: Partial<Record<string, string>>;
  readonly imageUrl: string;
  /** AMO has finished processing the upload (it fills image_size then). */
  readonly ready: boolean;
}

/** How long a 429 answer may ask us to wait before we give up (AMO allows 3 writes a minute). */
export const MAX_WAIT_MS = 120_000;
const MAX_TRIES = 4;
/**
 * The time between two writes. AMO allows 3 a minute, and a write it refuses for that still
 * counts against its hourly and daily limits, so writes are spaced to never meet that limit.
 */
const WRITE_GAP_MS = 21_000;
/** The writes AMO allows an hour; every write of the add-on API counts, refused ones included. */
const HOURLY_WRITES = 10;

class Amo {
  readonly #deps: Deps;
  /** The add-on id, URL-encoded. */
  readonly #id: string;
  /** Requests are signed; AMO then returns texts as stored (show_source) and skips its cache. */
  readonly signed: boolean;
  /** Writes AMO accepted in this run. */
  writes = 0;
  /** Writes sent in this run, refused ones included: what AMO counts against its limits. */
  #sent = 0;
  #lastWrite = -Infinity;

  constructor(deps: Deps, id: string) {
    this.#deps = deps;
    this.#id = encodeURIComponent(id);
    this.signed = Boolean(deps.env['WEB_EXT_API_KEY'] && deps.env['WEB_EXT_API_SECRET']);
  }

  #auth(): Record<string, string> {
    if (!this.signed) return {};
    const token = amoToken(
      this.#deps.env['WEB_EXT_API_KEY']!,
      this.#deps.env['WEB_EXT_API_SECRET']!,
      this.#deps.now(),
    );
    return {Authorization: `JWT ${token}`};
  }

  /** Stops the run, before sending anything more, unless `n` more writes fit in AMO's hour. */
  need(n: number): void {
    if (this.#sent + n > HOURLY_WRITES)
      throw new Refusal(
        `this run has sent ${this.#sent} of the ${HOURLY_WRITES} changes AMO allows an hour, so it stops here; run the same command again in an hour: it finishes what is left`,
      );
  }

  async call(
    method: 'GET' | 'PATCH' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<Record<string, unknown> | null> {
    const json = body !== undefined && !(body instanceof FormData);
    for (let attempt = 1; ; attempt++) {
      if (method !== 'GET') {
        this.need(1);
        const wait = this.#lastWrite + WRITE_GAP_MS - this.#deps.now();
        if (wait > 0) await this.#deps.sleep(wait);
        this.#lastWrite = this.#deps.now();
        this.#sent++;
      }
      const res = await this.#deps.fetch(new URL(`addons/addon/${this.#id}/${path}`, AMO_API), {
        method,
        headers: {...this.#auth(), ...(json ? {'Content-Type': 'application/json'} : {})},
        ...(body === undefined ? {} : {body: json ? JSON.stringify(body) : (body as FormData)}),
      });
      const text = await res.text();
      if (res.status === 429) {
        const wait = Number(res.headers.get('Retry-After') ?? '60') * 1000;
        if (attempt < MAX_TRIES && Number.isFinite(wait) && wait <= MAX_WAIT_MS) {
          this.#deps.stdout(`AMO asks to wait ${Math.ceil(wait / 1000)} s (its rate limit)\n`);
          await this.#deps.sleep(wait);
          continue;
        }
        throw new Refusal(
          `AMO's rate limit stopped ${method} ${path || '.'} (it allows 10 changes an hour and 24 a day); run the same command again later: it finishes what is left`,
        );
      }
      if (!res.ok)
        throw new Refusal(
          `AMO answered ${res.status} to ${method} ${path || '.'}: ${text.slice(0, 500)}`,
        );
      if (method !== 'GET') this.writes++;
      if (text.trim() === '') return null;
      const data: unknown = JSON.parse(text);
      if (!isRecord(data))
        throw new Refusal(`AMO sent an unexpected answer to ${method} ${path || '.'}`);
      return data;
    }
  }

  /** The add-on, its texts as stored when the request is signed. */
  async addon(): Promise<Record<string, unknown>> {
    return (await this.call('GET', `?${this.signed ? 'show_source=1&' : ''}disable_caching=1`))!;
  }

  async privacy(): Promise<string> {
    const p = await this.call(
      'GET',
      `eula_policy/?${this.signed ? 'show_source=1&' : ''}disable_caching=1`,
    );
    const v = isRecord(p?.['privacy_policy']) ? p['privacy_policy']['en-US'] : undefined;
    return typeof v === 'string' ? v : '';
  }

  async image(url: string): Promise<Uint8Array> {
    const u = new URL(url);
    if (u.protocol !== 'https:')
      throw new Refusal(`AMO sent a screenshot address that is not https`);
    const res = await this.#deps.fetch(u);
    if (!res.ok) throw new Refusal(`AMO answered ${res.status} to the screenshot ${u.pathname}`);
    if (Number(res.headers.get('Content-Length')) > MAX_IMAGE)
      throw new Refusal(`the screenshot ${u.pathname} is too large`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_IMAGE) throw new Refusal(`the screenshot ${u.pathname} is too large`);
    return bytes;
  }
}

function previewsOf(addon: Record<string, unknown>): Preview[] {
  const list = addon['previews'];
  if (!Array.isArray(list)) throw new Refusal('AMO sent no list of screenshots');
  return list
    .map((p: unknown): Preview => {
      if (!isRecord(p) || typeof p['id'] !== 'number' || typeof p['image_url'] !== 'string')
        throw new Refusal('AMO sent a screenshot without an id or an image address');
      return {
        id: p['id'],
        position: typeof p['position'] === 'number' ? p['position'] : 0,
        caption: isRecord(p['caption']) ? (p['caption'] as Record<string, string>) : {},
        imageUrl: p['image_url'],
        ready: Array.isArray(p['image_size']) && p['image_size'].length === 2,
      };
    })
    .sort((a, b) => a.position - b.position || a.id - b.id);
}

/**
 * Whether AMO's copy of a text equals ours (trimmed, as readListing keeps it). The summary is
 * plain text that AMO returns HTML-escaped, so it is compared once unescaped. Signed, AMO returns
 * the Markdown texts as stored (show_source), so they are compared as written; unsigned, AMO
 * renders them, so only their words are compared (normalise).
 */
function sameText(amo: Amo, field: string, now: string, want: string): boolean {
  if (field === 'summary') return decodeEntities(now).trim() === want;
  if (amo.signed) return now.replace(/\r\n/g, '\n').trim() === want;
  return normalise(now) === normalise(want);
}

/** Captions are plain text, and AMO returns them as stored. */
const sameCaption = (want: Localized, have: Preview['caption']): boolean =>
  LOCALES.every(l => (have[l] ?? '').trim() === want[l]);

/** Whether a kept screenshot needs another position or caption. */
const needsFix = (keep: Preview, i: number, shot: Screenshot): boolean =>
  keep.position !== i || !sameCaption(shot.caption, keep.caption);

export interface Plan {
  readonly texts: readonly {field: string; locale: Locale}[];
  readonly privacy: boolean;
  /** For each screenshot of store/amo, in order: the AMO preview showing its pixels, or null. */
  readonly screenshots: readonly {shot: Screenshot; keep: Preview | null}[];
  readonly remove: readonly Preview[];
  /** How many changes AMO will count against its rate limit. */
  readonly writes: number;
}

async function plan(amo: Amo, listing: Listing, addon: Record<string, unknown>): Promise<Plan> {
  const texts: {field: string; locale: Locale}[] = [];
  for (const f of TEXT_FIELDS) {
    const have = isRecord(addon[f.field]) ? (addon[f.field] as Record<string, unknown>) : {};
    for (const l of LOCALES) {
      const now = typeof have[l] === 'string' ? (have[l] as string) : '';
      if (!sameText(amo, f.field, now, listing.texts[f.field][l]))
        texts.push({field: f.field, locale: l});
    }
  }
  const privacy = !sameText(amo, 'privacy_policy', await amo.privacy(), listing.privacy);
  const previews = previewsOf(addon);
  const busy = previews.filter(p => !p.ready);
  if (busy.length > 0) {
    const ids = busy.map(p => p.id).join(', ');
    throw new Refusal(
      `AMO is still processing screenshot ${ids}; run this again in a few minutes. If this lasts more than an hour, AMO has failed to process it: delete screenshot ${ids} on AMO's website, then run this again`,
    );
  }
  // A screenshot that cannot be downloaded or read stops the run: it is never taken for one with
  // other pixels, which would delete it.
  const pixels = new Map<number, string>();
  for (const p of previews) {
    try {
      pixels.set(p.id, pngPixels(await amo.image(p.imageUrl)).sha256);
    } catch (e) {
      throw new Refusal(
        `cannot read screenshot ${p.id} from AMO (${e instanceof Error ? e.message : String(e)}); run this again later, or delete that screenshot on AMO's website if this lasts`,
      );
    }
  }
  const used = new Set<number>();
  const screenshots = listing.screenshots.map(shot => {
    const keep = previews.find(p => !used.has(p.id) && pixels.get(p.id) === shot.pixels) ?? null;
    if (keep) used.add(keep.id);
    return {shot, keep};
  });
  const remove = previews.filter(p => !used.has(p.id));
  // A new screenshot is an upload and a caption; a kept one changes only when it has to.
  const uploads = screenshots.filter(s => !s.keep).length;
  const fixes = screenshots.filter(({shot, keep}, i) => keep && needsFix(keep, i, shot)).length;
  return {
    texts,
    privacy,
    screenshots,
    remove,
    writes: (texts.length > 0 ? 1 : 0) + (privacy ? 1 : 0) + 2 * uploads + remove.length + fixes,
  };
}

function describe(p: Plan, signed: boolean): string {
  const lines: string[] = [];
  lines.push(
    p.texts.length === 0
      ? 'texts: unchanged'
      : `texts to set: ${p.texts.map(t => `${t.field} (${t.locale})`).join(', ')}`,
  );
  if (p.texts.some(t => t.field === 'summary'))
    lines.push('a new summary sends the add-on to AMO content review');
  if (!signed)
    lines.push(
      'without the AMO key, the description, developer comments and privacy policy are compared by their words: a change that only touches their formatting is not shown, but the real run sends it',
    );
  lines.push(`privacy policy: ${p.privacy ? 'to set' : 'unchanged'}`);
  p.screenshots.forEach(({shot, keep}, i) =>
    lines.push(
      `screenshot ${i + 1}: ${shot.file} ${keep ? `is on AMO (preview ${keep.id})` : 'to upload'}`,
    ),
  );
  for (const r of p.remove)
    lines.push(`screenshot to delete: preview ${r.id} (${r.caption['en-US'] ?? ''})`);
  lines.push(
    p.writes === 0
      ? 'nothing to change'
      : `${p.writes} change(s) to send, one every ${WRITE_GAP_MS / 1000} s (AMO allows 3 a minute)`,
  );
  if (p.writes > HOURLY_WRITES)
    lines.push(
      `AMO allows ${HOURLY_WRITES} changes an hour: this run stops part way, never between an upload and its caption, and running the same command again an hour later finishes it`,
    );
  return `${lines.join('\n')}\n`;
}

/** Sends the plan; returns the AMO ids of the screenshots, in the order of store/amo. */
async function apply(amo: Amo, listing: Listing, p: Plan): Promise<number[]> {
  if (p.texts.length > 0) {
    const body: Record<string, Record<string, string>> = {};
    for (const t of p.texts)
      (body[t.field] ??= {})[t.locale] = listing.texts[t.field as keyof Listing['texts']][t.locale];
    await amo.call('PATCH', '', body);
  }
  if (p.privacy)
    await amo.call('PATCH', 'eula_policy/', {privacy_policy: {'en-US': listing.privacy}});
  // AMO takes a caption only as JSON, so an upload carries its position and its caption follows
  // at once; an upload starts only while AMO's hour has room for both, so a run that stops never
  // leaves a screenshot without its caption. Each upload is followed by the deletion of one
  // screenshot no longer listed, so the listing never has fewer than before; then the other
  // deletions, then the positions and captions of the kept screenshots.
  const ids: number[] = [];
  const remove = [...p.remove];
  for (const [i, {shot, keep}] of p.screenshots.entries()) {
    if (keep) {
      ids.push(keep.id);
      continue;
    }
    amo.need(2);
    const form = new FormData();
    form.set(
      'image',
      new Blob([new Uint8Array(shot.bytes)], {type: 'image/png'}),
      shot.file.split('/')[1]!,
    );
    form.set('position', String(i));
    const created = await amo.call('POST', 'previews/', form);
    const id = created?.['id'];
    if (typeof id !== 'number')
      throw new Refusal(`AMO returned no id for the uploaded ${shot.file}`);
    await amo.call('PATCH', `previews/${id}/`, {position: i, caption: {...shot.caption}});
    ids.push(id);
    const old = remove.shift();
    if (old) await amo.call('DELETE', `previews/${old.id}/`);
  }
  for (const r of remove) await amo.call('DELETE', `previews/${r.id}/`);
  for (const [i, {shot, keep}] of p.screenshots.entries())
    if (keep && needsFix(keep, i, shot))
      await amo.call('PATCH', `previews/${keep.id}/`, {position: i, caption: {...shot.caption}});
  return ids;
}

/**
 * What differs between store/amo and the listing AMO shows now ([] when they agree). Screenshots
 * are checked by their AMO ids: AMO processes a new upload in the background, so its image is not
 * read back at once (the next run matches it by its pixels).
 */
async function verify(amo: Amo, listing: Listing, ids: readonly number[]): Promise<string[]> {
  const addon = await amo.addon();
  const wrong: string[] = [];
  for (const f of TEXT_FIELDS) {
    const have = isRecord(addon[f.field]) ? (addon[f.field] as Record<string, unknown>) : {};
    for (const l of LOCALES) {
      const now = typeof have[l] === 'string' ? (have[l] as string) : '';
      if (!sameText(amo, f.field, now, listing.texts[f.field][l]))
        wrong.push(`${f.field} (${l}) differs`);
    }
  }
  if (!sameText(amo, 'privacy_policy', await amo.privacy(), listing.privacy))
    wrong.push('the privacy policy differs');
  const previews = previewsOf(addon);
  if (previews.map(p => p.id).join() !== ids.join())
    wrong.push(
      `the screenshots on AMO are [${previews.map(p => p.id).join(', ')}], not [${ids.join(', ')}]`,
    );
  listing.screenshots.forEach((shot, i) => {
    const p = previews.find(x => x.id === ids[i]);
    if (p && !sameCaption(shot.caption, p.caption))
      wrong.push(`screenshot ${i + 1} (${shot.file}) has another caption`);
  });
  return wrong;
}

export async function main(argv: readonly string[], deps: Deps): Promise<number> {
  let args;
  try {
    args = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {'dry-run': {type: 'boolean'}, help: {type: 'boolean'}},
    });
  } catch (e) {
    deps.stderr(`${e instanceof Error ? e.message : String(e)}\n${USAGE}`);
    return EXIT.usage;
  }
  if (args.values.help === true) {
    deps.stdout(USAGE);
    return EXIT.done;
  }
  const tag = args.positionals.length === 1 ? args.positionals[0]! : '';
  const m = /^v(\d+\.\d+\.\d+)$/.exec(tag);
  if (m === null) {
    deps.stderr(USAGE);
    return EXIT.usage;
  }
  const dryRun = args.values['dry-run'] === true;
  if (!dryRun && !(deps.env['WEB_EXT_API_KEY'] && deps.env['WEB_EXT_API_SECRET'])) {
    deps.stderr('WEB_EXT_API_KEY and WEB_EXT_API_SECRET must be set (for example with bws run)\n');
    return EXIT.usage;
  }
  const version = m[1]!;
  try {
    const commit = await deps.commitOf(tag);
    if (commit === null) throw new Refusal(`there is no tag ${tag} in this clone`);
    const manifest: unknown = JSON.parse(
      new TextDecoder().decode(
        (await deps.readAt(commit, 'extension/manifest.json')) ?? new Uint8Array(),
      ) || 'null',
    );
    const gecko =
      isRecord(manifest) && isRecord(manifest['browser_specific_settings'])
        ? manifest['browser_specific_settings']['gecko']
        : undefined;
    const id = isRecord(gecko) ? gecko['id'] : undefined;
    if (typeof id !== 'string') throw new Refusal('the manifest at the tag names no add-on id');
    const listing = await readListing(deps, commit);
    const amo = new Amo(deps, id);
    const addon = await amo.addon();
    const served = isRecord(addon['current_version'])
      ? addon['current_version']['version']
      : undefined;
    if (served !== version)
      throw new Refusal(
        `AMO serves version ${String(served)}, not ${version}: the listing changes once AMO has approved ${version}`,
      );
    const p = await plan(amo, listing, addon);
    deps.stdout(describe(p, amo.signed));
    if (dryRun) {
      deps.stdout('dry run: nothing was sent to AMO\n');
      return EXIT.done;
    }
    const ids = await apply(amo, listing, p);
    const wrong = await verify(amo, listing, ids);
    if (wrong.length > 0)
      throw new Refusal(`the listing on AMO does not match store/amo:\n- ${wrong.join('\n- ')}`);
    deps.stdout(
      `the AMO listing matches ${LISTING_DIR} at ${tag} (${amo.writes} change(s) sent)\n`,
    );
    return EXIT.done;
  } catch (e) {
    deps.stderr(`refused: ${e instanceof Error ? e.message : String(e)}\n`);
    return EXIT.refused;
  }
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

const git = (args: readonly string[]): Promise<{ok: boolean; out: Buffer}> =>
  new Promise(resolve =>
    execFile('git', [...args], {encoding: 'buffer', maxBuffer: 64 * 1024 * 1024}, (err, stdout) =>
      resolve({ok: err === null, out: stdout}),
    ),
  );

if (isEntryPoint()) {
  process.exitCode = await main(process.argv.slice(2), {
    readAt: async (rev, path) => {
      const r = await git(['show', `${rev}:${path}`]);
      return r.ok ? new Uint8Array(r.out) : null;
    },
    commitOf: async tag => {
      const r = await git(['rev-parse', '--verify', '--quiet', `${tag}^{commit}`]);
      return r.ok ? r.out.toString('utf8').trim() : null;
    },
    fetch,
    env: process.env,
    now: () => Date.now(),
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    stdout: t => void process.stdout.write(t),
    stderr: t => void process.stderr.write(t),
  });
}
