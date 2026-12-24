import { describe, expect, it, vi } from 'vitest';
import { serviceWorkerSource } from './serviceWorkerSource.ts';

const SCOPE = 'https://example.test/bingo/';
const PREFIX = `bingostage:${SCOPE}:`;

/** A tiny stand-in for a `Response`: the URL it was stored or fetched for. */
interface FakeResponse {
  readonly url: string;
  readonly from: 'cache' | 'network';
}

/** A tiny stand-in for a `Request`: its URL and the init the worker passed. */
class FakeRequest {
  constructor(
    readonly url: string,
    readonly init: { cache?: string } = {},
  ) {}
}

class FakeCache {
  readonly entries = new Map<string, FakeResponse>();
  addAll = vi.fn(async (requests: FakeRequest[]) => {
    for (const { url } of requests) {
      this.entries.set(url, { url, from: 'cache' });
    }
  });
  match = vi.fn(async (url: string) => this.entries.get(url));
}

class FakeCacheStorage {
  readonly caches = new Map<string, FakeCache>();
  open = vi.fn(async (name: string) => {
    let cache = this.caches.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.caches.set(name, cache);
    }
    return cache;
  });
  keys = vi.fn(async () => [...this.caches.keys()]);
  delete = vi.fn(async (name: string) => this.caches.delete(name));
}

type Listener = (event: unknown) => void;

function load(entries = ['index.html', 'assets/app.js', 'assets/chime.wav']) {
  const listeners = new Map<string, Listener>();
  const caches = new FakeCacheStorage();
  const self = {
    registration: { scope: SCOPE },
    location: { origin: 'https://example.test' },
    caches,
    clients: { claim: vi.fn(async () => undefined) },
    Request: FakeRequest,
    fetch: vi.fn(async (url: string): Promise<FakeResponse> => ({ url, from: 'network' })),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
  };
  new Function('self', serviceWorkerSource({ version: 'v1', entries }))(self);

  /** Dispatches an extendable event and waits for what it passed to `waitUntil`. */
  async function lifecycle(type: 'install' | 'activate') {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get(type)!({ waitUntil: (p: Promise<unknown>) => (pending = p) });
    await pending;
  }

  /** Dispatches a fetch event; returns the response, or `undefined` if the worker let it pass. */
  async function request(url: string, init: { method?: string; mode?: string } = {}) {
    let response: Promise<FakeResponse> | undefined;
    listeners.get('fetch')!({
      request: { url, method: init.method ?? 'GET', mode: init.mode ?? 'cors' },
      respondWith: (r: Promise<FakeResponse>) => (response = r),
    });
    return response === undefined ? undefined : await response;
  }

  return { self, caches, lifecycle, request };
}

describe('install', () => {
  it('precaches every entry, resolved against the scope, under the versioned cache', async () => {
    const { caches, lifecycle } = load();
    await lifecycle('install');
    expect([...caches.caches.keys()]).toEqual([`${PREFIX}v1`]);
    expect(caches.caches.get(`${PREFIX}v1`)!.addAll).toHaveBeenCalledWith([
      new FakeRequest(`${SCOPE}index.html`, { cache: 'reload' }),
      new FakeRequest(`${SCOPE}assets/app.js`, { cache: 'reload' }),
      new FakeRequest(`${SCOPE}assets/chime.wav`, { cache: 'reload' }),
    ]);
  });

  it('fails when an entry cannot be cached', async () => {
    const { caches, lifecycle } = load();
    caches.open.mockResolvedValueOnce(
      Object.assign(new FakeCache(), { addAll: vi.fn().mockRejectedValue(new Error('offline')) }),
    );
    await expect(lifecycle('install')).rejects.toThrow('offline');
  });
});

describe('activate', () => {
  it('deletes older caches of this deployment only, then claims the pages', async () => {
    const { self, caches, lifecycle } = load();
    for (const name of [
      `${PREFIX}old`,
      `${PREFIX}v1`,
      'bingostage:https://example.test/other/:old',
      'unrelated',
    ]) {
      await caches.open(name);
    }
    await lifecycle('activate');
    expect([...caches.caches.keys()]).toEqual([
      `${PREFIX}v1`,
      'bingostage:https://example.test/other/:old',
      'unrelated',
    ]);
    expect(self.clients.claim).toHaveBeenCalledOnce();
  });
});

describe('fetch', () => {
  async function installed() {
    const worker = load();
    await worker.lifecycle('install');
    return worker;
  }

  it('serves precached assets from the cache', async () => {
    const { self, request } = await installed();
    expect(await request(`${SCOPE}assets/app.js`)).toEqual({
      url: `${SCOPE}assets/app.js`,
      from: 'cache',
    });
    expect(self.fetch).not.toHaveBeenCalled();
  });

  it.each(['', '?view=projection', '?view=single', 'index.html', 'index.html?view=projection#x'])(
    'serves the cached app shell for a navigation to %j',
    async (path) => {
      const { request } = await installed();
      expect(await request(`${SCOPE}${path}`, { mode: 'navigate' })).toEqual({
        url: `${SCOPE}index.html`,
        from: 'cache',
      });
    },
  );

  it('falls back to the network when the cache has lost an entry', async () => {
    const { caches, request } = await installed();
    caches.caches.get(`${PREFIX}v1`)!.entries.delete(`${SCOPE}assets/app.js`);
    expect(await request(`${SCOPE}assets/app.js`)).toEqual({
      url: `${SCOPE}assets/app.js`,
      from: 'network',
    });
  });

  it.each([
    ['a cross-origin request', 'https://other.test/a.js', {}],
    ['a non-GET request', `${SCOPE}assets/app.js`, { method: 'POST' }],
    ['a request that is not precached', `${SCOPE}assets/missing.js`, {}],
    ['a navigation outside the app shell', `${SCOPE}docs/`, { mode: 'navigate' }],
  ])('leaves %s to the browser', async (_name, url, init) => {
    const { request } = await installed();
    expect(await request(url, init)).toBeUndefined();
  });
});

describe('serviceWorkerSource', () => {
  it('embeds the version and entries as JSON literals', () => {
    const source = serviceWorkerSource({ version: 'abc', entries: ['a"b.js'] });
    expect(source).toContain('const VERSION = "abc";');
    expect(source).toContain('const ENTRIES = ["a\\"b.js"];');
  });
});
