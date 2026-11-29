// amo-listing: runs against a fake AMO that renders Markdown, wraps links and re-encodes
// screenshots the way the real one does; nothing is sent to AMO.
import {deflateSync} from 'node:zlib';
import {describe, expect, it} from 'vitest';
import {EXIT, main, normalise, pngPixels, type Deps} from './amo-listing.ts';

const COMMIT = 'c'.repeat(40);
const ID = 'intactwarden@phawrylak';
const ADDON = `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(ID)}/`;
const enc = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

/**
 * A PNG of `width`×`height` pixels from `pixel(x, y)`, each row with filter `filter`. A gray PNG
 * takes the first value of each pixel; `idat` replaces the compressed pixel data.
 */
function png(
  width: number,
  height: number,
  pixel: (x: number, y: number) => readonly number[],
  o: {
    readonly filter?: number;
    readonly rgba?: boolean;
    readonly gray?: boolean;
    readonly depth?: number;
    readonly color?: number;
    readonly idat?: Uint8Array;
  } = {},
): Uint8Array {
  const ch = (o.gray ? 1 : 3) + (o.rgba ? 1 : 0);
  const stride = width * ch;
  const px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = pixel(x, y);
      const c = o.gray ? p.slice(0, 1) : p.slice(0, 3);
      px.set(o.rgba ? [...c, p[3] ?? 255] : c, y * stride + x * ch);
    }
  const f = o.filter ?? 0;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const v = px[y * stride + x]!;
      const a = x >= ch ? px[y * stride + x - ch]! : 0;
      const b = y > 0 ? px[(y - 1) * stride + x]! : 0;
      const c = x >= ch && y > 0 ? px[(y - 1) * stride + x - ch]! : 0;
      const pa = Math.abs(b - c);
      const pb = Math.abs(a - c);
      const pc = Math.abs(a + b - 2 * c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const pred = [0, a, b, (a + b) >> 1, paeth][f]!;
      raw[y * (stride + 1) + 1 + x] = (v - pred) & 0xff;
    }
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(enc.encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, height);
  ihdr.set([o.depth ?? 8, o.color ?? (o.gray ? 0 : 2) + (o.rgba ? 4 : 0), 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', o.idat ?? deflateSync(raw)),
    chunk('IEND', new Uint8Array()),
  ];
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

/** Building a screenshot takes a while; the tests only read them. */
const shots = new Map<string, Uint8Array>();
function cached(key: string, make: () => Uint8Array): Uint8Array {
  let bytes = shots.get(key);
  if (bytes === undefined) shots.set(key, (bytes = make()));
  return bytes;
}

/** A 1280×800 screenshot: a flat colour with a gradient stripe, so that filters matter. */
const shot = (r: number, o: Parameters<typeof png>[3] = {}) =>
  cached(`shot ${r} ${JSON.stringify(o)}`, () =>
    png(1280, 800, (x, y) => (y < 8 ? [x & 0xff, y * 30, r] : [r, 40, 200]), o),
  );
/** A 1280×800 screenshot in shades of gray only. */
const grayShot = (v: number, o: Parameters<typeof png>[3] = {}) =>
  cached(`gray ${v} ${JSON.stringify(o)}`, () =>
    png(1280, 800, (x, y) => (y < 8 ? [x & 0xff, x & 0xff, x & 0xff] : [v, v, v]), o),
  );

const CAPTION = (n: number) => ({'en-US': `Screenshot ${n}.`, pl: `Zrzut ${n}.`});

/** store/amo at the tag. */
function files(over: Record<string, string | Uint8Array | null> = {}): Map<string, Uint8Array> {
  const base: Record<string, string | Uint8Array | null> = {
    'extension/manifest.json': JSON.stringify({browser_specific_settings: {gecko: {id: ID}}}),
    'store/amo/summary.en-US.txt':
      "Blocks Bitwarden & Vaultwarden code that does not match the vendor's release.\n",
    'store/amo/summary.pl.txt': 'Blokuje kod sejfu, który nie zgadza się z wydaniem.\n',
    'store/amo/description.en-US.md':
      'IntactWarden checks the vault. **Code that does not match does not run.**\n\n- First point.\n- Source: https://github.com/phawrylak/IntactWarden\n',
    'store/amo/description.pl.md': 'IntactWarden sprawdza sejf.\n',
    'store/amo/developer-comments.en-US.md':
      'Bug reports: https://github.com/phawrylak/IntactWarden/issues\n',
    'store/amo/developer-comments.pl.md':
      'Zgłoszenia: https://github.com/phawrylak/IntactWarden/issues\n',
    'store/amo/privacy-policy.en-US.md': '**Privacy**\n\nIntactWarden collects no data.\n',
    'store/amo/screenshots.json': JSON.stringify({
      screenshots: [1, 2, 3].map(n => ({file: `screenshots/${n}.png`, caption: CAPTION(n)})),
    }),
    'store/amo/screenshots/1.png': shot(10),
    'store/amo/screenshots/2.png': shot(20),
    'store/amo/screenshots/3.png': shot(30),
    ...over,
  };
  const m = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(base))
    if (v !== null) m.set(k, typeof v === 'string' ? enc.encode(v) : v);
  return m;
}

/** What AMO stores for Markdown text: rendered, with links wrapped in its redirector. */
const render = (md: string) =>
  md
    .trim()
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\n)- (.*)/g, '$1<li>$2</li>')
    .replace(
      /(https:\/\/[^\s<]+)/g,
      '<a href="https://prod.outgoing.example/v1/x/$1" rel="nofollow">$1</a>',
    );

interface Preview {
  id: number;
  position: number;
  caption: Record<string, string>;
  png: Uint8Array;
  /** AMO has not finished processing the upload. */
  busy?: boolean;
  /** Downloading the image fails (a connection reset, say). */
  fails?: boolean;
  /** The Content-Length AMO's server sends with the image. */
  length?: number;
}

/** AMO returns the summary HTML-escaped, signed or not (an apostrophe stays as it is). */
const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function amoWorld(
  o: {
    readonly version?: string;
    readonly ignoreWrites?: boolean;
    readonly previews?: Preview[];
    /** Answer the first N writes with 429 and this Retry-After. */
    readonly throttle?: {readonly times: number; readonly retryAfter: number};
  } = {},
) {
  let throttled = 0;
  const sleeps: number[] = [];
  let clock = 1_794_000_000_000;
  const f = files();
  const text = (k: string) => new TextDecoder().decode(f.get(k)!);
  // AMO stores the text as sent; signed reads with show_source get it back as stored.
  const listed = (file: string, ext: string) => ({
    'en-US': text(`store/amo/${file}.en-US.${ext}`).trim(),
    pl: text(`store/amo/${file}.pl.${ext}`).trim(),
  });
  const state = {
    addon: {
      summary: listed('summary', 'txt'),
      description: listed('description', 'md'),
      developer_comments: listed('developer-comments', 'md'),
    } as Record<string, Record<string, string>>,
    privacy: text('store/amo/privacy-policy.en-US.md').trim(),
    // AMO re-encodes what it keeps: other filters, sometimes RGBA, same pixels.
    previews: (o.previews ??
      [10, 20, 30].map((r, i) => ({
        id: 100 + i,
        position: i,
        caption: CAPTION(i + 1),
        png: shot(r, {filter: (i % 4) + 1, rgba: i === 1}),
      }))) as Preview[],
    nextId: 200,
  };
  const writes: string[] = [];
  const bodies: unknown[] = [];
  const fetchFn = (async (input: URL | string, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? 'GET';
    const json = (status: number, data: unknown) =>
      new Response(data === null ? null : JSON.stringify(data), {status});
    const headers = (init.headers ?? {}) as Record<string, string>;
    const signed = String(headers['Authorization'] ?? '').startsWith('JWT ');
    const [path, query = ''] = url.split('?');
    const source = signed && query.includes('show_source=1');
    // Without the header, fetch sends a string body as text/plain, which AMO refuses.
    if (method === 'PATCH' && headers['Content-Type'] !== 'application/json')
      return json(415, {detail: 'Unsupported media type'});
    if (method !== 'GET') {
      if (o.throttle && throttled < o.throttle.times) {
        throttled++;
        return new Response('{"detail":"throttled"}', {
          status: 429,
          headers: {'Retry-After': String(o.throttle.retryAfter)},
        });
      }
      writes.push(`${method} ${url.replace(ADDON, '')}`);
      bodies.push(typeof init.body === 'string' ? JSON.parse(init.body) : init.body);
      if (!signed) return json(401, {detail: 'no auth'});
    }
    const m = /\/user-media\/(\d+)\.png$/.exec(url);
    if (m) {
      const p = state.previews.find(x => x.id === Number(m[1]));
      if (p?.fails) throw new TypeError('fetch failed');
      return p
        ? new Response(new Blob([new Uint8Array(p.png)]), {
            status: 200,
            headers: {'Content-Length': String(p.length ?? p.png.length)},
          })
        : json(404, {});
    }
    const view = (v: Record<string, string>, f: (t: string) => string) =>
      Object.fromEntries(Object.entries(v).map(([l, t]) => [l, f(t)]));
    if (path === ADDON && method === 'GET') {
      return json(200, {
        current_version: {version: o.version ?? '1.2.3'},
        summary: view(state.addon['summary']!, escape),
        description: view(state.addon['description']!, t => (source ? t : render(t))),
        developer_comments: view(state.addon['developer_comments']!, t => (source ? t : render(t))),
        previews: state.previews.map(p => ({
          id: p.id,
          position: p.position,
          caption: p.caption,
          image_size: p.busy ? [] : [1280, 800],
          image_url: `https://addons.mozilla.org/user-media/${p.id}.png`,
        })),
      });
    }
    if (path === `${ADDON}eula_policy/` && method === 'GET')
      return json(200, {
        eula: null,
        privacy_policy: {'en-US': source ? state.privacy : render(state.privacy)},
      });
    if (o.ignoreWrites) return json(200, {});
    if (url === ADDON && method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as Record<string, Record<string, string>>;
      for (const [k, v] of Object.entries(body))
        for (const [l, t] of Object.entries(v)) state.addon[k]![l] = t;
      return json(200, {});
    }
    if (url === `${ADDON}eula_policy/` && method === 'PATCH') {
      state.privacy = (
        JSON.parse(String(init.body)) as {privacy_policy: {'en-US': string}}
      ).privacy_policy['en-US'];
      return json(200, {});
    }
    if (url === `${ADDON}previews/` && method === 'POST') {
      const form = init.body as FormData;
      const bytes = new Uint8Array(await (form.get('image') as File).arrayBuffer());
      const id = state.nextId++;
      state.previews.push({
        id,
        position: Number(form.get('position') ?? 0),
        caption: {},
        png: bytes,
      });
      return json(201, {id});
    }
    const pm = /previews\/(\d+)\/$/.exec(url);
    if (pm && method === 'PATCH') {
      const p = state.previews.find(x => x.id === Number(pm[1]))!;
      const body = JSON.parse(String(init.body)) as {
        position?: number;
        caption?: Record<string, string>;
      };
      if (body.position !== undefined) p.position = body.position;
      if (body.caption) p.caption = {...p.caption, ...body.caption};
      return json(200, {});
    }
    if (pm && method === 'DELETE') {
      state.previews = state.previews.filter(x => x.id !== Number(pm[1]));
      return json(204, null);
    }
    return json(404, {});
  }) as typeof fetch;
  const out: string[] = [];
  const deps = (
    repo = f,
    env: Record<string, string> = {
      WEB_EXT_API_KEY: 'user:1:2',
      WEB_EXT_API_SECRET: 'top-secret-value',
    },
  ): Deps => ({
    readAt: async (rev, path) => (rev === COMMIT ? (repo.get(path) ?? null) : null),
    commitOf: async tag => (tag === 'v1.2.3' ? COMMIT : null),
    fetch: fetchFn,
    env,
    now: () => clock,
    sleep: async ms => {
      sleeps.push(ms);
      clock += ms;
    },
    stdout: t => void out.push(t),
    stderr: t => void out.push(t),
  });
  return {state, writes, bodies, sleeps, deps, out: () => out.join('')};
}

describe('amo-listing', () => {
  it('changes nothing when the listing already matches store/amo (rendered texts, re-encoded screenshots)', async () => {
    const w = amoWorld();
    expect(await main(['v1.2.3'], w.deps())).toBe(EXIT.done);
    expect(w.writes).toEqual([]);
    expect(w.out()).toContain('texts: unchanged');
    expect(w.out()).toContain('privacy policy: unchanged');
    expect(w.out()).toContain('nothing to change');
    expect(w.out()).toContain('the AMO listing matches store/amo at v1.2.3 (0 change(s) sent)');
  });

  it('sets only the texts that changed, and the privacy policy when it changed', async () => {
    const w = amoWorld();
    const repo = files({
      'store/amo/description.pl.md': 'IntactWarden sprawdza sejf, zanim go uruchomisz.\n',
      'store/amo/privacy-policy.en-US.md': '**Privacy**\n\nIntactWarden collects no data at all.\n',
    });
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.done);
    expect(w.writes).toEqual(['PATCH ', 'PATCH eula_policy/']);
    expect(w.bodies[0]).toEqual({
      description: {pl: 'IntactWarden sprawdza sejf, zanim go uruchomisz.'},
    });
    expect(w.bodies[1]).toEqual({
      privacy_policy: {'en-US': '**Privacy**\n\nIntactWarden collects no data at all.'},
    });
  });

  it('replaces a changed screenshot: uploads and captions it, deletes the old one, keeps the others and the order', async () => {
    const w = amoWorld();
    const repo = files({'store/amo/screenshots/1.png': shot(99)});
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.done);
    expect(w.writes).toEqual(['POST previews/', 'PATCH previews/200/', 'DELETE previews/100/']);
    // The upload carries its position; its caption follows at once, as JSON.
    expect((w.bodies[0] as FormData).get('position')).toBe('0');
    expect(w.bodies[1]).toEqual({position: 0, caption: CAPTION(1)});
    // Writes go out 21 s apart, so AMO's 3-a-minute limit never refuses one.
    expect(w.sleeps).toEqual([21_000, 21_000]);
    expect(w.out()).toContain('3 change(s) to send, one every 21 s');
    expect(w.state.previews.map(p => [p.id, p.position])).toEqual([
      [101, 1],
      [102, 2],
      [200, 0],
    ]);
    expect(w.out()).toContain('screenshot 1: screenshots/1.png to upload');
    expect(w.out()).toContain('screenshot to delete: preview 100');
  });

  it('reorders and re-captions kept screenshots without uploading them again', async () => {
    const w = amoWorld();
    const repo = files({
      'store/amo/screenshots.json': JSON.stringify({
        screenshots: [
          {file: 'screenshots/2.png', caption: CAPTION(2)},
          {file: 'screenshots/1.png', caption: {'en-US': 'New caption.', pl: 'Nowy podpis.'}},
          {file: 'screenshots/3.png', caption: CAPTION(3)},
        ],
      }),
    });
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.done);
    expect(w.writes).toEqual(['PATCH previews/101/', 'PATCH previews/100/']);
    expect(w.bodies).toEqual([
      {position: 0, caption: CAPTION(2)},
      {position: 1, caption: {'en-US': 'New caption.', pl: 'Nowy podpis.'}},
    ]);
  });

  it('sends a formatting-only change when it can read the stored text, not in an unsigned dry run', async () => {
    const repo = files({
      'store/amo/description.pl.md': '**IntactWarden** sprawdza sejf.\n',
    });
    const dry = amoWorld();
    expect(await main(['--dry-run', 'v1.2.3'], dry.deps(repo, {}))).toBe(EXIT.done);
    expect(dry.out()).toContain('texts: unchanged');
    expect(dry.out()).toContain('without the AMO key, the description');
    const w = amoWorld();
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.done);
    expect(w.bodies[0]).toEqual({description: {pl: '**IntactWarden** sprawdza sejf.'}});
    expect(w.out()).not.toContain('without the AMO key');
  });

  it('compares the summary and the captions exactly, with or without the key', async () => {
    const repo = files({
      'store/amo/summary.pl.txt': 'Blokuje kod sejfu, który **nie** zgadza się z wydaniem.\n',
      'store/amo/screenshots.json': JSON.stringify({
        screenshots: [1, 2, 3].map(n => ({
          file: `screenshots/${n}.png`,
          caption: n === 2 ? {'en-US': 'Screenshot **2**.', pl: 'Zrzut 2.'} : CAPTION(n),
        })),
      }),
    });
    const dry = amoWorld();
    expect(await main(['--dry-run', 'v1.2.3'], dry.deps(repo, {}))).toBe(EXIT.done);
    expect(dry.out()).toContain('texts to set: summary (pl)');
    expect(dry.out()).toContain('2 change(s) to send');
    const w = amoWorld();
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.done);
    expect(w.writes).toEqual(['PATCH ', 'PATCH previews/101/']);
    expect(w.bodies[1]).toEqual({
      position: 1,
      caption: {'en-US': 'Screenshot **2**.', pl: 'Zrzut 2.'},
    });
  });

  it('waits as long as AMO asks when it hits the rate limit, then goes on', async () => {
    const w = amoWorld({throttle: {times: 2, retryAfter: 21}});
    const repo = files({'store/amo/summary.pl.txt': 'Inny opis.\n'});
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.done);
    expect(w.sleeps).toEqual([21_000, 21_000]);
    expect(w.writes).toEqual(['PATCH ']);
    expect(w.out()).toContain('a new summary sends the add-on to AMO content review');
  });

  it('stops on a long rate-limit wait and says that running it again finishes the job', async () => {
    const w = amoWorld({throttle: {times: 1, retryAfter: 3600}});
    expect(await main(['v1.2.3'], w.deps(files({'store/amo/summary.pl.txt': 'Inny.\n'})))).toBe(
      EXIT.refused,
    );
    expect(w.sleeps).toEqual([]);
    expect(w.out()).toContain('run the same command again later');
  });

  it('waits for AMO to finish processing a screenshot before comparing pixels', async () => {
    const w = amoWorld({
      previews: [10, 20, 30].map((r, i) => ({
        id: 100 + i,
        position: i,
        caption: CAPTION(i + 1),
        png: shot(r),
        busy: i === 2,
      })),
    });
    expect(await main(['--dry-run', 'v1.2.3'], w.deps())).toBe(EXIT.refused);
    expect(w.out()).toContain('AMO is still processing screenshot 102');
    expect(w.out()).toContain("delete screenshot 102 on AMO's website");
  });

  it('stops before an upload that would not fit in the hour with its caption; the next run finishes', async () => {
    const w = amoWorld();
    const repo = files({
      'store/amo/screenshots.json': JSON.stringify({
        screenshots: [1, 2, 3, 4, 5].map(n => ({
          file: `screenshots/${n}.png`,
          caption: CAPTION(n),
        })),
      }),
      ...Object.fromEntries(
        [1, 2, 3, 4, 5].map(n => [`store/amo/screenshots/${n}.png`, shot(60 + n)]),
      ),
    });
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.refused);
    expect(w.out()).toContain('13 change(s) to send');
    expect(w.out()).toContain('AMO allows 10 changes an hour: this run stops part way');
    expect(w.out()).toContain('run the same command again in an hour');
    // Nine writes: three screenshots replaced, each uploaded, captioned, then an old one deleted.
    expect(w.writes).toEqual(
      [200, 201, 202].flatMap((id, i) => [
        'POST previews/',
        `PATCH previews/${id}/`,
        `DELETE previews/${100 + i}/`,
      ]),
    );
    expect(w.state.previews.map(p => [p.id, p.caption])).toEqual([
      [200, CAPTION(1)],
      [201, CAPTION(2)],
      [202, CAPTION(3)],
    ]);
    // An hour later, the same command finishes the job.
    w.writes.length = 0;
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.done);
    expect(w.writes).toEqual([
      'POST previews/',
      'PATCH previews/203/',
      'POST previews/',
      'PATCH previews/204/',
    ]);
  });

  it('a dry run needs no key, shows the plan and sends nothing', async () => {
    const w = amoWorld();
    const repo = files({
      'store/amo/screenshots/2.png': shot(77),
      'store/amo/summary.pl.txt': 'Inny opis.\n',
    });
    expect(await main(['--dry-run', 'v1.2.3'], w.deps(repo, {}))).toBe(EXIT.done);
    expect(w.writes).toEqual([]);
    expect(w.out()).toContain('texts to set: summary (pl)');
    expect(w.out()).toContain('screenshot 2: screenshots/2.png to upload');
    expect(w.out()).toContain('screenshot to delete: preview 101');
    expect(w.out()).toContain('dry run: nothing was sent to AMO');
  });

  it('refuses to change the listing before AMO serves the version, and sends nothing', async () => {
    const w = amoWorld({version: '1.2.2'});
    expect(await main(['v1.2.3'], w.deps(files({'store/amo/summary.pl.txt': 'Inny.\n'})))).toBe(
      EXIT.refused,
    );
    expect(w.writes).toEqual([]);
    expect(w.out()).toContain('AMO serves version 1.2.2, not 1.2.3');
  });

  it('reports a listing that AMO did not change as a failure', async () => {
    const w = amoWorld({ignoreWrites: true});
    expect(
      await main(['v1.2.3'], w.deps(files({'store/amo/summary.en-US.txt': 'Other words.\n'}))),
    ).toBe(EXIT.refused);
    expect(w.out()).toContain('summary (en-US) differs');
    expect(w.out()).not.toContain('top-secret-value');
  });

  it('reports screenshots that AMO did not reorder or re-caption as a failure', async () => {
    const w = amoWorld({ignoreWrites: true});
    const repo = files({
      'store/amo/screenshots.json': JSON.stringify({
        screenshots: [
          {file: 'screenshots/2.png', caption: CAPTION(2)},
          {file: 'screenshots/1.png', caption: {'en-US': 'New caption.', pl: 'Nowy podpis.'}},
          {file: 'screenshots/3.png', caption: CAPTION(3)},
        ],
      }),
    });
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.refused);
    expect(w.out()).toContain('the screenshots on AMO are [100, 101, 102], not [101, 100, 102]');
    expect(w.out()).toContain('screenshot 2 (screenshots/1.png) has another caption');
  });

  it('reports a privacy policy that AMO did not change as a failure', async () => {
    const w = amoWorld({ignoreWrites: true});
    const repo = files({'store/amo/privacy-policy.en-US.md': 'IntactWarden collects nothing.\n'});
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.refused);
    expect(w.writes).toEqual(['PATCH eula_policy/']);
    expect(w.out()).toContain('the privacy policy differs');
  });

  it('matches a gray screenshot that AMO stores as a gray PNG', async () => {
    const repo = files({'store/amo/screenshots/3.png': grayShot(128)});
    const w = amoWorld({
      previews: [shot(10), shot(20), grayShot(128, {gray: true, filter: 4})].map((p, i) => ({
        id: 100 + i,
        position: i,
        caption: CAPTION(i + 1),
        png: p,
      })),
    });
    expect(await main(['v1.2.3'], w.deps(repo))).toBe(EXIT.done);
    expect(w.writes).toEqual([]);
  });

  it.each<[string, Partial<Preview>, string]>([
    ['cannot be downloaded', {fails: true}, 'fetch failed'],
    ['is cut short', {png: shot(20).subarray(0, 5000)}, 'cannot read screenshot 101'],
    ['is in a format this tool does not read', {png: shot(20, {depth: 16})}, 'only 8-bit'],
    ['is announced as larger than 4 MiB', {length: 5 * 1024 * 1024}, 'too large'],
  ])('stops, deleting nothing, when a screenshot on AMO %s', async (_name, over, message) => {
    const w = amoWorld({
      previews: [10, 20, 30].map((r, i) => ({
        id: 100 + i,
        position: i,
        caption: CAPTION(i + 1),
        png: shot(r),
        ...(i === 1 ? over : {}),
      })),
    });
    expect(await main(['v1.2.3'], w.deps())).toBe(EXIT.refused);
    expect(w.writes).toEqual([]);
    expect(w.out()).toContain(message);
  });

  it.each<[string, Record<string, string | Uint8Array | null>, string]>([
    [
      'a screenshot that is not 1280×800',
      {'store/amo/screenshots/2.png': png(640, 400, () => [1, 2, 3])},
      'not 1280×800',
    ],
    [
      'two screenshots with the same pixels',
      {'store/amo/screenshots/3.png': shot(10, {filter: 2})},
      'same pixels',
    ],
    ['a missing screenshot', {'store/amo/screenshots/3.png': null}, 'screenshots/3.png is missing'],
    [
      'a missing Polish description',
      {'store/amo/description.pl.md': null},
      'description.pl.md is missing',
    ],
    [
      'a summary over 250 characters',
      {'store/amo/summary.en-US.txt': 'x'.repeat(251)},
      'longer than 250',
    ],
    [
      'a caption without Polish',
      {
        'store/amo/screenshots.json': JSON.stringify({
          screenshots: [{file: 'screenshots/1.png', caption: {'en-US': 'A.'}}],
        }),
      },
      'has no pl text',
    ],
    [
      'a screenshot outside screenshots/',
      {
        'store/amo/screenshots.json': JSON.stringify({
          screenshots: [{file: '../x.png', caption: CAPTION(1)}],
        }),
      },
      'screenshots/<name>.png',
    ],
    [
      'a heading in the description',
      {'store/amo/description.en-US.md': 'Intro.\n\n## How it works\n\nIt checks.\n'},
      'description.en-US.md has a heading',
    ],
    [
      'an underlined heading in the developer comments',
      {'store/amo/developer-comments.pl.md': 'Zgłoszenia\n---\n\nNa GitHubie.\n'},
      'developer-comments.pl.md has a heading (a line underlined',
    ],
    [
      'an image in the privacy policy',
      {'store/amo/privacy-policy.en-US.md': 'No data.\n\n![logo](https://example.org/l.png)\n'},
      'privacy-policy.en-US.md has an image',
    ],
  ])('refuses %s before contacting AMO', async (_name, over, message) => {
    const w = amoWorld();
    expect(await main(['v1.2.3'], w.deps(files(over)))).toBe(EXIT.refused);
    expect(w.writes).toEqual([]);
    expect(w.out()).toContain(message);
  });

  it('accepts a horizontal rule, which AMO drops without losing text', async () => {
    const w = amoWorld();
    const repo = files({
      'store/amo/description.pl.md': 'IntactWarden sprawdza sejf.\n\n---\n\nKoniec.\n',
    });
    expect(await main(['--dry-run', 'v1.2.3'], w.deps(repo))).toBe(EXIT.done);
    expect(w.out()).toContain('texts to set: description (pl)');
  });

  it('needs the AMO key unless it is a dry run, and a tag in this clone', async () => {
    const w = amoWorld();
    expect(await main(['v1.2.3'], w.deps(files(), {WEB_EXT_API_KEY: 'user:1:2'}))).toBe(EXIT.usage);
    expect(await main(['v9.9.9'], w.deps())).toBe(EXIT.refused);
    expect(w.out()).toContain('there is no tag v9.9.9');
  });

  it.each([[[]], [['1.2.3']], [['v1.2']], [['v1.2.3', 'v1.2.4']], [['--bogus', 'v1.2.3']]])(
    'rejects the arguments %j',
    async argv => {
      expect(await main(argv, amoWorld().deps())).toBe(EXIT.usage);
    },
  );
});

describe('pngPixels', () => {
  const pixel = (x: number, y: number) => [(x * 7 + y) & 0xff, (x * y) & 0xff, (255 - x) & 0xff];

  it('gives the same hash for the same pixels in every filter, and for an opaque RGBA copy', () => {
    const want = pngPixels(png(17, 9, pixel)).sha256;
    for (const filter of [1, 2, 3, 4])
      expect(pngPixels(png(17, 9, pixel, {filter})).sha256).toBe(want);
    expect(pngPixels(png(17, 9, pixel, {rgba: true, filter: 4})).sha256).toBe(want);
  });

  it('tells one changed pixel, a transparent pixel and another size apart', () => {
    const want = pngPixels(png(17, 9, pixel)).sha256;
    expect(
      pngPixels(png(17, 9, (x, y) => (x === 16 && y === 8 ? [0, 0, 1] : pixel(x, y)))).sha256,
    ).not.toBe(want);
    expect(
      pngPixels(png(17, 9, (x, y) => [...pixel(x, y), x === 0 ? 254 : 255], {rgba: true})).sha256,
    ).not.toBe(want);
    expect(pngPixels(png(9, 17, pixel)).sha256).not.toBe(want);
  });

  it('reads gray as RGB with equal values, and gray with alpha as RGBA', () => {
    const gray = (x: number, y: number) => {
      const v = (x * 13 + y * 5) & 0xff;
      return [v, v, v, x === 3 ? 100 : 255];
    };
    expect(pngPixels(png(17, 9, gray, {gray: true, filter: 4})).sha256).toBe(
      pngPixels(png(17, 9, gray)).sha256,
    );
    expect(pngPixels(png(17, 9, gray, {gray: true, rgba: true, filter: 1})).sha256).toBe(
      pngPixels(png(17, 9, gray, {rgba: true})).sha256,
    );
    expect(pngPixels(png(17, 9, gray, {gray: true, rgba: true})).sha256).not.toBe(
      pngPixels(png(17, 9, gray)).sha256,
    );
  });

  it.each([
    ['16-bit', {depth: 16}],
    ['palette', {color: 3}],
  ])('refuses a %s PNG', (_n, o) => {
    expect(() => pngPixels(png(4, 4, pixel, o))).toThrow(/only 8-bit gray, RGB or RGBA/);
  });

  it('stops inflating at the size the header announces', () => {
    const bomb = png(4, 4, pixel, {idat: deflateSync(new Uint8Array(16 * 1024 * 1024))});
    expect(() => pngPixels(bomb)).toThrow(RangeError);
  });

  it('refuses what is not a PNG', () => {
    expect(() => pngPixels(enc.encode('GIF89a'))).toThrow(/not a PNG/);
  });
});

describe('normalise', () => {
  it('reads Markdown and the HTML AMO renders from it as the same words', () => {
    const md =
      'Checks the vault. **It blocks.**\n\n- One.\n- Two: https://example.org/a\n\n[Guide](https://example.org/g)';
    const html =
      'Checks the vault. <strong>It blocks.</strong>\n\n<ul><li>One.</li><li>Two: <a href="https://out.example/x/https%3A//example.org/a" rel="nofollow">https://example.org/a</a></li></ul>\n\n<a href="https://out.example/g">Guide</a>';
    expect(normalise(md)).toBe(normalise(html));
    expect(normalise('A &amp; B &#39;C&#x27;')).toBe("A & B 'C'");
    expect(normalise(md)).not.toBe(normalise(md.replace('blocks', 'warns')));
  });
});
