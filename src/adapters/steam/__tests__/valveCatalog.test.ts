import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  files: new Map<string, Uint8Array<ArrayBuffer>>(),
  assets: vi.fn(),
  bundle: { buildId: '0', itemCount: 1, size: 0, sha256: '', parts: [] as { assetId: number; size: number }[] },
}));

async function checksum(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

vi.mock('@/adapters/steam/valveCatalogAssets', () => ({ bundledValveCatalog: state.bundle }));
vi.mock('expo-asset', () => ({ Asset: { fromModule: state.assets } }));
vi.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: (Directory | string)[]) {
      this.uri = parts.map((part) => typeof part === 'string' ? part : part.uri).join('/');
    }
    get name() { return this.uri.split('/').at(-1)!; }
    get exists() { return state.files.has(this.uri); }
    get size() { return state.files.get(this.uri)?.length ?? 0; }
    get modificationTime() { return [...state.files.keys()].indexOf(this.uri); }
    create() { state.files.set(this.uri, new Uint8Array()); }
    delete() { state.files.delete(this.uri); }
    async move(target: File) {
      state.files.set(target.uri, state.files.get(this.uri)!);
      this.delete();
      this.uri = target.uri;
    }
    async digest() { return checksum(state.files.get(this.uri)!); }
    open() {
      let offset = 0;
      return {
        size: this.size,
        readBytes: async (count: number) => {
          const bytes = state.files.get(this.uri)!.subarray(offset, offset + count);
          offset += bytes.length;
          return bytes;
        },
        writeBytes: async (bytes: Uint8Array) => {
          const old = state.files.get(this.uri)!;
          const next = new Uint8Array(old.length + bytes.length);
          next.set(old);
          next.set(bytes, old.length);
          state.files.set(this.uri, next);
        },
        close() {},
      };
    }
  }
  class Directory {
    uri: string;
    constructor(parent: string, name: string) { this.uri = `${parent}/${name}`; }
    create() {}
    list() {
      return [...state.files.keys()].filter((uri) => uri.startsWith(this.uri + '/')).map((uri) => new File(uri));
    }
  }
  return { Directory, File, FileMode: { ReadOnly: 1, WriteOnly: 2 }, Paths: { document: '/docs' } };
});

vi.mock('expo-sqlite', () => ({
  async openDatabaseAsync(name: string, _options: unknown, directory: string) {
    const bytes = state.files.get(`${directory}/${name}`)!;
    return {
      execAsync: async () => {},
      closeAsync: async () => {},
      getFirstAsync: async (query: string) => {
        if (query.includes('application_id')) return { application_id: 1129535043 };
        if (query.includes('user_version')) return { user_version: 1 };
        return { build_id: new TextDecoder().decode(bytes) };
      },
      getAllAsync: async (query: string) => query.includes('sqlite_schema')
        ? [{ name: 'catalog_metadata' }, { name: 'catalog_item' }, { name: 'catalog_image' }]
        : [{ nameEn: '★ Classic Knife | Blue Steel', nameZh: '海豹短刀（★） | 蓝钢', imageId: 1 }],
    };
  },
}));

async function setBundle(buildId: string, first = buildId.slice(0, 1)) {
  const encoder = new TextEncoder();
  state.files.set('/ota/1', encoder.encode(first));
  state.files.set('/ota/2', encoder.encode(buildId.slice(1)));
  Object.assign(state.bundle, {
    buildId,
    size: buildId.length,
    sha256: await checksum(encoder.encode(buildId)),
    parts: [{ assetId: 1, size: 1 }, { assetId: 2, size: buildId.length - 1 }],
  });
}

describe('versioned Valve catalog assets', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('EXPO_OS', 'android');
    state.files.clear();
    state.assets.mockReset().mockImplementation((assetId: number) => ({ localUri: `/ota/${assetId}` }));
  });

  afterEach(() => vi.unstubAllEnvs());

  it('installs the fixed assets and reuses the same catalog on the next launch', async () => {
    await setBundle('27459479');
    let service = await import('@/adapters/steam/valveCatalog');
    await Promise.all([service.loadValveCatalog(), service.loadValveCatalog()]);
    expect(service.getValveCatalogInfo()).toEqual({ buildId: '27459479', itemCount: 1, isBundledVersion: true });
    expect(state.assets.mock.calls).toEqual([[1], [2]]);

    vi.resetModules();
    service = await import('@/adapters/steam/valveCatalog');
    await service.loadValveCatalog();
    expect(service.getValveCatalogInfo()?.isBundledVersion).toBe(true);
    expect(state.assets).toHaveBeenCalledTimes(2);
  });

  it('keeps the previous catalog when a new resource fails verification and can retry the fixed assets', async () => {
    await setBundle('27459479');
    let service = await import('@/adapters/steam/valveCatalog');
    await service.loadValveCatalog();

    await setBundle('27500000', '9');
    vi.resetModules();
    service = await import('@/adapters/steam/valveCatalog');
    await expect(service.loadValveCatalog()).rejects.toThrow('checksum');
    expect(service.getValveCatalogInfo()).toEqual({ buildId: '27459479', itemCount: 1, isBundledVersion: false });
    expect([...state.files.keys()]).not.toContain(`/docs/valve-catalog/bundled-${state.bundle.sha256}.sqlite.pending`);

    await setBundle('27500000');
    await service.loadValveCatalog();
    expect(service.getValveCatalogInfo()).toEqual({ buildId: '27500000', itemCount: 1, isBundledVersion: true });
  });
});
