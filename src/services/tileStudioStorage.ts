import type { TileCatalogueDocument, TileCollection, TileProduct } from '../types';

const DB_NAME = 'tilevision_tile_studio_v1';
const DB_VERSION = 1;
const STORE_CUSTOM_TILES = 'custom_tiles';
const STORE_COLLECTIONS = 'collections';
const STORE_CATALOGUES = 'catalogues';

// In-memory sync cache so Three.js & CanvasTexture engines can resolve custom tiles synchronously
const customTileRegistry = new Map<string, TileProduct>();

export function registerCustomTilesInMemory(tiles: TileProduct[]) {
  customTileRegistry.clear();
  for (const t of tiles) {
    customTileRegistry.set(t.id, t);
  }
}

export function getCustomTileFromRegistry(id: string): TileProduct | undefined {
  return customTileRegistry.get(id);
}

export function getAllCustomTilesFromRegistry(): TileProduct[] {
  return Array.from(customTileRegistry.values());
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CUSTOM_TILES)) {
        db.createObjectStore(STORE_CUSTOM_TILES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_COLLECTIONS)) {
        db.createObjectStore(STORE_COLLECTIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CATALOGUES)) {
        db.createObjectStore(STORE_CATALOGUES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readAllFromStore<T>(storeName: string, lsFallbackKey: string): Promise<T[]> {
  try {
    const db = await openDB();
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(lsFallbackKey);
      return raw ? (JSON.parse(raw) as T[]) : [];
    } catch {
      return [];
    }
  }
}

async function writeAllToStore<T extends { id: string }>(
  storeName: string,
  items: T[],
  lsFallbackKey: string
): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.clear();
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      localStorage.setItem(lsFallbackKey, JSON.stringify(items));
    } catch {
      // ignore quota errors
    }
  }
}

export async function loadTileStudioState(): Promise<{
  customTiles: TileProduct[];
  collections: TileCollection[];
  catalogues: TileCatalogueDocument[];
}> {
  const [customTiles, collections, catalogues] = await Promise.all([
    readAllFromStore<TileProduct>(STORE_CUSTOM_TILES, 'tv_studio_tiles_v1'),
    readAllFromStore<TileCollection>(STORE_COLLECTIONS, 'tv_studio_collections_v1'),
    readAllFromStore<TileCatalogueDocument>(STORE_CATALOGUES, 'tv_studio_catalogues_v1'),
  ]);
  registerCustomTilesInMemory(customTiles);
  return { customTiles, collections, catalogues };
}

export async function saveCustomTiles(tiles: TileProduct[]): Promise<void> {
  registerCustomTilesInMemory(tiles);
  await writeAllToStore(STORE_CUSTOM_TILES, tiles, 'tv_studio_tiles_v1');
}

export async function saveTileCollections(collections: TileCollection[]): Promise<void> {
  await writeAllToStore(STORE_COLLECTIONS, collections, 'tv_studio_collections_v1');
}

export async function saveCatalogueDocuments(docs: TileCatalogueDocument[]): Promise<void> {
  await writeAllToStore(STORE_CATALOGUES, docs, 'tv_studio_catalogues_v1');
}
