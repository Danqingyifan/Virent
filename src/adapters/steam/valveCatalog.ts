import type { Directory, File } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { ItemDictionaryRecord, ValvePresentation } from '@/types/domain';
import type { BundledValveCatalog } from '@/adapters/steam/valveCatalogAssets';
import {
  findValvePresentation,
  indexValveCatalog,
  type ValveCatalogRow,
} from '@/adapters/steam/valveCatalogNames';

const APPLICATION_ID = 1129535043;
const MAX_ITEMS = 30000;
const MAX_IMAGE_BYTES = 192 * 1024;
const COPY_CHUNK_BYTES = 1024 * 1024;
const bundledFilename = /^bundled-[a-f0-9]{64}\.sqlite$/;
const catalogFilename = /^(?:catalog-\d+-[a-z0-9]+|bundled-[a-f0-9]{64})\.sqlite$/;

export interface ValveCatalogInfo {
  buildId: string;
  itemCount: number;
  isBundledVersion: boolean;
}

interface CatalogSearchEntry {
  row: ValveCatalogRow;
  zhLower: string;
  enLower: string;
}

interface ActiveCatalog {
  id: string;
  db: SQLiteDatabase;
  rows: ValveCatalogRow[];
  searchEntries: CatalogSearchEntry[];
  index: ReturnType<typeof indexValveCatalog>;
  info: ValveCatalogInfo;
  iconLoads: Map<number, Promise<string | undefined>>;
  iconUris: Map<number, string>;
}

let activeCatalog: ActiveCatalog | undefined;
let loadingCatalog: Promise<void> | undefined;

async function getCatalogDirectory(): Promise<Directory> {
  const { Directory, Paths } = await import('expo-file-system');
  return new Directory(Paths.document, 'valve-catalog');
}

function removeTempFile(file: File) {
  try {
    if (file.exists) file.delete();
  } catch {
    // A failed cleanup must not hide an import or thumbnail error.
  }
}

async function openCatalogFile(file: File, directory: Directory): Promise<SQLiteDatabase> {
  const { openDatabaseAsync } = await import('expo-sqlite');
  const db = await openDatabaseAsync(file.name, { useNewConnection: true }, directory.uri);
  try {
    await db.execAsync('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;');
    return db;
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}

async function readCatalog(db: SQLiteDatabase) {
  const applicationId = await db.getFirstAsync<{ application_id: number }>('PRAGMA application_id');
  const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  if (applicationId?.application_id !== APPLICATION_ID || version?.user_version !== 1) {
    throw new Error('Invalid Valve catalog format');
  }
  const tables = await db.getAllAsync<{ name: string }>(
    `SELECT name FROM sqlite_schema WHERE type = 'table' AND sql LIKE 'CREATE TABLE %'
      AND name IN ('catalog_metadata', 'catalog_item', 'catalog_image')`,
  );
  if (tables.length !== 3) throw new Error('Missing Valve catalog tables');
  const metadata = await db.getFirstAsync<{ build_id: string }>('SELECT build_id FROM catalog_metadata');
  if (typeof metadata?.build_id !== 'string' || !/^\d{1,16}$/.test(metadata.build_id)) {
    throw new Error('Invalid Valve build number');
  }
  const rows = await db.getAllAsync<ValveCatalogRow>(
    `SELECT substr(name_en, 1, 251) AS nameEn, substr(name_zh, 1, 251) AS nameZh, image_id AS imageId
      FROM catalog_item LIMIT ${MAX_ITEMS + 1}`,
  );
  if (rows.length === 0 || rows.length > MAX_ITEMS || rows.some((row) => (
    typeof row.nameEn !== 'string' || !row.nameEn.trim() || row.nameEn.length > 250
    || typeof row.nameZh !== 'string' || row.nameZh.length > 250
    || !Number.isSafeInteger(row.imageId) || row.imageId <= 0
  ))) {
    throw new Error('Invalid Valve catalog entries');
  }
  return {
    info: { buildId: metadata.build_id, itemCount: rows.length },
    rows,
    index: indexValveCatalog(rows),
  };
}

async function openInstalledCatalog(
  file: File,
  directory: Directory,
  expected?: BundledValveCatalog,
): Promise<ActiveCatalog> {
  const db = await openCatalogFile(file, directory);
  try {
    const { info, rows, index } = await readCatalog(db);
    if (expected && (info.buildId !== expected.buildId || info.itemCount !== expected.itemCount)) {
      throw new Error('Bundled Valve catalog metadata does not match');
    }
    const searchEntries: CatalogSearchEntry[] = rows.map((row) => ({
      row,
      zhLower: row.nameZh.toLowerCase(),
      enLower: row.nameEn.toLowerCase(),
    }));
    return {
      id: file.name,
      db,
      rows,
      searchEntries,
      index,
      info: { ...info, isBundledVersion: Boolean(expected) },
      iconLoads: new Map(),
      iconUris: new Map(),
    };
  } catch (error) {
    await db.closeAsync().catch(() => {});
    throw error;
  }
}

async function writeBundledCatalog(bundle: BundledValveCatalog, directory: Directory, target: File) {
  const [{ Asset }, { File, FileMode }] = await Promise.all([
    import('expo-asset'),
    import('expo-file-system'),
  ]);
  const pendingName = `${target.name}.pending`;
  const stage = new File(directory, pendingName);
  stage.create({ overwrite: true });
  try {
    const destination = stage.open(FileMode.WriteOnly);
    try {
      for (const part of bundle.parts) {
        const asset = Asset.fromModule(part.assetId);
        if (!asset.localUri) await asset.downloadAsync();
        if (!asset.localUri) throw new Error('Missing bundled Valve catalog asset');
        const source = new File(asset.localUri).open(FileMode.ReadOnly);
        try {
          let remaining = part.size;
          if (source.size !== remaining) throw new Error('Unexpected Valve catalog asset size');
          while (remaining > 0) {
            const bytes = await source.readBytes(Math.min(remaining, COPY_CHUNK_BYTES));
            if (bytes.length === 0) throw new Error('Incomplete Valve catalog asset');
            await destination.writeBytes(bytes);
            remaining -= bytes.length;
          }
        } finally {
          source.close();
        }
      }
    } finally {
      destination.close();
    }
    if (stage.size !== bundle.size || await stage.digest('SHA-256') !== bundle.sha256) {
      throw new Error('Bundled Valve catalog checksum does not match');
    }
    await stage.move(target, { overwrite: true });
  } finally {
    removeTempFile(new File(directory, pendingName));
  }
}

function activateCatalog(catalog: ActiveCatalog) {
  const previous = activeCatalog;
  activeCatalog = catalog;
  if (previous) {
    // Requests already using the old connection can finish before it closes.
    void Promise.allSettled(previous.iconLoads.values()).then(() => previous.db.closeAsync()).catch(() => {});
  }
}

async function loadBundledOrPreviousCatalog(): Promise<void> {
  const { bundledValveCatalog: bundle } = await import('@/adapters/steam/valveCatalogAssets');
  if (!bundle) return;
  const filename = `bundled-${bundle.sha256}.sqlite`;
  if (activeCatalog?.id === filename) return;

  const directory = await getCatalogDirectory();
  const { File } = await import('expo-file-system');
  directory.create({ idempotent: true, intermediates: true });
  const target = new File(directory, filename);
  if (target.exists && target.size === bundle.size) {
    const catalog = await openInstalledCatalog(target, directory, bundle).catch(() => null);
    if (catalog) {
      activateCatalog(catalog);
      return;
    }
  }

  const previousFiles = directory.list()
    .filter((entry): entry is File => entry instanceof File
      && entry.name !== filename && catalogFilename.test(entry.name))
    .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0));
  try {
    await writeBundledCatalog(bundle, directory, target);
    activateCatalog(await openInstalledCatalog(target, directory, bundle));
  } catch (error) {
    if (!activeCatalog) {
      for (const file of previousFiles) {
        const catalog = await openInstalledCatalog(file, directory).catch(() => null);
        if (!catalog) continue;
        activateCatalog(catalog);
        break;
      }
    }
    throw error;
  }
  // Keep one previous bundled version available for recovery, plus any prior manual import.
  previousFiles.filter((file) => bundledFilename.test(file.name)).slice(1).forEach(removeTempFile);
}

export async function loadValveCatalog(): Promise<void> {
  if (process.env.EXPO_OS !== 'android' && process.env.EXPO_OS !== 'ios') return;
  loadingCatalog ??= loadBundledOrPreviousCatalog().finally(() => { loadingCatalog = undefined; });
  await loadingCatalog;
}

export function getValveCatalogInfo(): ValveCatalogInfo | null {
  return activeCatalog?.info ?? null;
}

export function searchValveCatalog(query: string, limit = 12): ValveCatalogRow[] {
  const catalog = activeCatalog;
  const q = query.trim().toLowerCase();
  if (!catalog || !q || limit <= 0) return [];

  const startsMatches: ValveCatalogRow[] = [];
  const containsMatches: ValveCatalogRow[] = [];
  const seen = new Set<string>();

  for (const entry of catalog.searchEntries) {
    const { row, zhLower, enLower } = entry;
    if (seen.has(row.nameEn)) continue;
    if (zhLower.startsWith(q) || enLower.startsWith(q)) {
      seen.add(row.nameEn);
      startsMatches.push(row);
    } else if (zhLower.includes(q) || enLower.includes(q)) {
      seen.add(row.nameEn);
      containsMatches.push(row);
    }
    if (startsMatches.length >= limit) break;
  }

  return [...startsMatches, ...containsMatches].slice(0, limit);
}

const ZH_WEAPON_ALIASES: readonly [RegExp, string][] = [
  [/USP\s*消音版/gi, 'USP 消音型'],
  [/M4A1\s*消音版/gi, 'M4A1 消音型'],
  [/PP[-－]野牛/gi, 'PP-野牛'],
  [/CZ75\s*自动型/gi, 'CZ75 自动手枪'],
  [/R8\s*左轮手枪/gi, 'R8 左轮手枪'],
  [/格洛克\s*18\s*型/gi, '格洛克 18 型'],
  [/FN57/gi, 'FN57'],
];

/**
 * Resolves a Chinese/English marketplace skin name (from OCR or manual input)
 * to its exact official Valve catalog `marketHashName` and `cnName`, including
 * vanilla knives (`短剑 (★)`, `骷髅匕首 (★)`).
 */
export function resolveValveCatalogName(
  rawName: string,
): { marketHashName: string; cnName: string } | null {
  const catalog = activeCatalog;
  const trimmed = rawName.trim();
  if (!catalog || !trimmed) return null;

  const candidates = new Set<string>([trimmed]);
  let aliased = trimmed;
  for (const [pattern, replacement] of ZH_WEAPON_ALIASES) {
    if (pattern.test(aliased)) {
      aliased = aliased.replace(pattern, replacement);
    }
  }
  candidates.add(aliased);

  for (const candidate of candidates) {
    const direct = findValvePresentation(
      { marketHashName: '', cnName: candidate },
      catalog.index,
      catalog.id,
    );
    if (direct) {
      return { marketHashName: direct.nameEn, cnName: direct.nameZh };
    }
  }

  // Fallback for vanilla knives/gloves written in Chinese without a `|` finish (e.g. "短剑 (★)", "海豹短刀")
  if (!trimmed.includes('|')) {
    const normQuery = trimmed
      .normalize('NFKC')
      .replace(/[（()）★\s]/g, '')
      .toLowerCase();
    if (normQuery.length >= 2) {
      for (const entry of catalog.searchEntries) {
        if (!entry.row.nameEn.startsWith('★ ') || entry.row.nameEn.includes('|')) {
          continue;
        }
        const normZh = entry.row.nameZh
          .normalize('NFKC')
          .replace(/[（()）★\s]/g, '')
          .toLowerCase();
        if (normZh === normQuery) {
          return { marketHashName: entry.row.nameEn, cnName: entry.row.nameZh };
        }
      }
    }
  }

  return null;
}

export function getValvePresentation(item: ItemDictionaryRecord): ValvePresentation | undefined {
  const catalog = activeCatalog;
  return catalog ? findValvePresentation(item, catalog.index, catalog.id) : undefined;
}

export function peekValveThumbnail(
  presentation: Pick<ValvePresentation, 'catalogId' | 'imageId'>,
): string | undefined {
  const catalog = activeCatalog;
  if (!catalog || catalog.id !== presentation.catalogId) return undefined;
  return catalog.iconUris.get(presentation.imageId);
}

export async function getValveThumbnail(
  presentation: Pick<ValvePresentation, 'catalogId' | 'imageId'>,
): Promise<string | undefined> {
  const catalog = activeCatalog;
  if (!catalog || catalog.id !== presentation.catalogId) return undefined;
  const imageId = presentation.imageId;
  const cachedUri = catalog.iconUris.get(imageId);
  if (cachedUri) return cachedUri;
  const inFlight = catalog.iconLoads.get(imageId);
  if (inFlight) return inFlight;

  const load = (async () => {
    const { Directory, File, Paths } = await import('expo-file-system');
    const cache = new Directory(Paths.cache, 'valve-thumbnails');
    const image = new File(cache, `${catalog.id}-${imageId}.png`);
    if (image.exists && image.size > 0) {
      catalog.iconUris.set(imageId, image.uri);
      return image.uri;
    }
    const row = await catalog.db.getFirstAsync<{ png: Uint8Array }>(
      "SELECT png FROM catalog_image WHERE id = ? AND typeof(png) = 'blob' AND length(png) BETWEEN 24 AND ?",
      imageId, MAX_IMAGE_BYTES,
    );
    const bytes = row?.png;
    if (!bytes || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return undefined;
    const dimensions = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dimensions.getUint32(16) > 192 || dimensions.getUint32(20) > 144) return undefined;
    cache.create({ idempotent: true, intermediates: true });
    const temp = new File(cache, `${catalog.id}-${imageId}.pending`);
    try {
      await temp.write(bytes);
      await temp.move(image, { overwrite: true });
      catalog.iconUris.set(imageId, image.uri);
      return image.uri;
    } finally {
      if (!image.exists) removeTempFile(temp);
    }
  })();
  catalog.iconLoads.set(imageId, load);
  try {
    return await load;
  } finally {
    catalog.iconLoads.delete(imageId);
  }
}
