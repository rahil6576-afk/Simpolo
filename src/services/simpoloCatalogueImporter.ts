import type {
  CatalogueDataQualityReport,
  CatalogueImportHistoryEntry,
  TileApplication,
  TileCategory,
  TileCollection,
  TileFinish,
  TileImageAsset,
  TileProduct,
} from '../types';

const IMPORT_HISTORY_KEY = 'simpolo_import_history_v1';

const NON_TILE_KEYWORDS =
  /\b(bathware|sanitaryware|sanitary|faucet|mixer|tap|shower\s*panel|wc|commode|toilet|wash\s*basin|basin|urinal|cistern|bathtub|jacuzzi|mirror|vanity|furniture|cabinet|towel\s*rack|robe\s*hook|accessory|accessories|soap\s*dispenser)\b/i;

export interface RawTileFeedRecord {
  id?: string;
  slug?: string;
  sku?: string;
  name?: string;
  collection?: string;
  collectionId?: string;
  category?: string;
  widthMm?: number | string;
  heightMm?: number | string;
  thicknessMm?: number | string;
  finish?: string;
  lookAndFeel?: string;
  materialType?: string;
  colorFamily?: string;
  application?: string;
  suitableSpaces?: string[] | string;
  pricePerSqFt?: number | string;
  tilesPerBox?: number | string;
  coveragePerBoxSqM?: number | string;
  weightKg?: number | string;
  description?: string;
  sourceUrl?: string;
  primaryImageUrl?: string;
  surfaceImageUrl?: string;
  lifestyleImageUrl?: string;
  images?: Array<{ url: string; kind?: TileImageAsset['kind'] }>;
}

export interface TileImportBatchResult {
  entry: CatalogueImportHistoryEntry;
  upsertedTiles: TileProduct[];
  failedRecords: Array<{ name: string; reason: string; raw: RawTileFeedRecord }>;
  duplicates: Array<{ name: string; key: string }>;
  rejectedNonTiles: Array<{ name: string; reason: string }>;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[^0-9.]/g, '');
    const n = parseFloat(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function normalizeCategory(raw?: string, textContext = ''): TileCategory {
  const s = `${raw ?? ''} ${textContext}`.toLowerCase();
  if (/marble|calacatta|statuario|carrara|marquina|onyx/.test(s)) return 'Marble';
  if (/wood|oak|walnut|ash|plank|timber/.test(s)) return 'Wood-Look';
  if (/travertine|slate|sandstone|limestone|granite|stone/.test(s)) return 'Stone & Travertine';
  if (/concrete|cement|basalt|industrial/.test(s)) return 'Concrete & Industrial';
  if (/terrazzo|designer|mosaic/.test(s)) return 'Terrazzo & Designer';
  return 'Ceramic & Porcelain';
}

function normalizeFinish(raw?: string): TileFinish {
  const s = (raw ?? '').toLowerCase();
  if (/gloss|polish|high\s*gloss/.test(s)) return 'Glossy';
  if (/satin|lappato|semi/.test(s)) return 'Satin';
  if (/textur|rustic|anti[- ]?skid|carving/.test(s)) return 'Textured';
  return 'Matte';
}

function normalizeApplication(raw?: string): TileApplication | undefined {
  if (!raw) return undefined;
  const s = raw.toLowerCase();
  if (/outdoor|parking|exterior/.test(s)) return 'outdoor';
  if (/floor/.test(s) && /wall/.test(s)) return 'floor_and_wall';
  if (/wall/.test(s)) return 'wall';
  if (/floor/.test(s)) return 'floor';
  return undefined;
}

export function isStrictlyTileProduct(record: RawTileFeedRecord): boolean {
  const haystack = `${record.name ?? ''} ${record.category ?? ''} ${record.collection ?? ''} ${record.materialType ?? ''} ${record.description ?? ''}`;
  return !NON_TILE_KEYWORDS.test(haystack);
}

function buildDedupeKey(tile: {
  id?: string;
  slug?: string;
  sku?: string;
  name: string;
  widthMm?: number;
  heightMm?: number;
}): string {
  if (tile.sku?.trim()) return `sku:${tile.sku.trim().toLowerCase()}`;
  if (tile.slug?.trim()) return `slug:${tile.slug.trim().toLowerCase()}`;
  if (tile.id?.trim()) return `id:${tile.id.trim().toLowerCase()}`;
  return `name:${slugify(tile.name)}_${tile.widthMm ?? 0}x${tile.heightMm ?? 0}`;
}

export function parseCsvToRawRecords(csvText: string): RawTileFeedRecord[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (row: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      if (ch === '"') {
        if (inQuotes && row[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase().trim());
  const records: RawTileFeedRecord[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const get = (...names: string[]) => {
      for (const n of names) {
        const idx = headers.indexOf(n.toLowerCase());
        if (idx >= 0 && cols[idx]) return cols[idx];
      }
      return undefined;
    };
    records.push({
      id: get('id', 'product_id'),
      slug: get('slug', 'product_slug'),
      sku: get('sku', 'code'),
      name: get('name', 'product_name', 'title'),
      collection: get('collection', 'brandseries', 'series'),
      category: get('category', 'tile_category'),
      widthMm: get('widthmm', 'width_mm', 'width'),
      heightMm: get('heightmm', 'height_mm', 'height'),
      thicknessMm: get('thicknessmm', 'thickness_mm', 'thickness'),
      finish: get('finish', 'surface_finish'),
      lookAndFeel: get('lookandfeel', 'look_and_feel', 'look'),
      materialType: get('materialtype', 'material_type', 'material'),
      colorFamily: get('colorfamily', 'color_family', 'colour', 'color'),
      application: get('application'),
      suitableSpaces: get('suitablespaces', 'suitable_spaces'),
      pricePerSqFt: get('pricepersqft', 'price_per_sqft', 'price'),
      tilesPerBox: get('tilesperbox', 'tiles_per_box'),
      coveragePerBoxSqM: get('coverageperboxsqm', 'coverage_per_box_sqm'),
      weightKg: get('weightkg', 'weight_kg', 'weight'),
      description: get('description'),
      sourceUrl: get('sourceurl', 'source_url', 'url'),
      surfaceImageUrl: get('surfaceimageurl', 'surface_image_url', 'texture_url'),
      lifestyleImageUrl: get('lifestyleimageurl', 'lifestyle_image_url'),
      primaryImageUrl: get('primaryimageurl', 'primary_image_url', 'image_url', 'image'),
    });
  }
  return records;
}

export function runSafeTileImportBatch(
  records: RawTileFeedRecord[],
  existingTiles: TileProduct[],
  sourceType: CatalogueImportHistoryEntry['sourceType'],
  sourceName: string
): TileImportBatchResult {
  const now = new Date().toISOString();
  const existingByKey = new Map<string, TileProduct>();
  for (const t of existingTiles) {
    existingByKey.set(buildDedupeKey(t), t);
  }

  const seenInBatch = new Set<string>();
  const upsertedTiles: TileProduct[] = [];
  const failedRecords: TileImportBatchResult['failedRecords'] = [];
  const duplicates: TileImportBatchResult['duplicates'] = [];
  const rejectedNonTiles: TileImportBatchResult['rejectedNonTiles'] = [];

  let importedCount = 0;
  let updatedCount = 0;

  for (const raw of records) {
    const rawName = (raw.name ?? '').trim();
    if (!rawName) {
      failedRecords.push({ name: '(unnamed record)', reason: 'Missing product name', raw });
      continue;
    }

    if (!isStrictlyTileProduct(raw)) {
      rejectedNonTiles.push({
        name: rawName,
        reason: 'Excluded by strict tile-only filter (non-tile category/keyword detected)',
      });
      continue;
    }

    const widthMm = parseNumber(raw.widthMm);
    const heightMm = parseNumber(raw.heightMm);
    const key = buildDedupeKey({
      id: raw.id,
      slug: raw.slug,
      sku: raw.sku,
      name: rawName,
      widthMm,
      heightMm,
    });

    if (seenInBatch.has(key)) {
      duplicates.push({ name: rawName, key });
      continue;
    }
    seenInBatch.add(key);

    // Separate surface textures from lifestyle images — never use lifestyle as 3D texture
    const images: TileImageAsset[] = [];
    if (raw.surfaceImageUrl) {
      images.push({ url: raw.surfaceImageUrl, kind: 'surface' });
    }
    if (raw.primaryImageUrl && raw.primaryImageUrl !== raw.surfaceImageUrl) {
      images.push({ url: raw.primaryImageUrl, kind: 'product' });
    }
    if (raw.lifestyleImageUrl) {
      images.push({ url: raw.lifestyleImageUrl, kind: 'lifestyle' });
    }
    if (Array.isArray(raw.images)) {
      for (const img of raw.images) {
        if (img?.url && !images.some((e) => e.url === img.url)) {
          images.push({ url: img.url, kind: img.kind ?? 'product' });
        }
      }
    }

    const surfaceImage = images.find((i) => i.kind === 'surface');
    const existing = existingByKey.get(key);

    // Safe upsert: do not overwrite verified fields with empty incoming values
    const merged: TileProduct = {
      id: existing?.id ?? raw.id?.trim() ?? `simpolo-${slugify(rawName)}-${widthMm ?? 600}x${heightMm ?? 1200}`,
      slug: raw.slug?.trim() || existing?.slug || slugify(rawName),
      name: rawName || existing?.name || 'Untitled Tile',
      sku: raw.sku?.trim() || existing?.sku,
      brandSeries: raw.collection?.trim() || existing?.brandSeries || 'Simpolo Catalogue',
      manufacturer: existing?.manufacturer || 'Simpolo',
      collectionId: raw.collectionId?.trim() || existing?.collectionId,
      category: raw.category
        ? normalizeCategory(raw.category, rawName)
        : existing?.category ?? normalizeCategory(undefined, rawName),
      widthMm: widthMm && widthMm >= 50 ? widthMm : existing?.widthMm ?? 600,
      heightMm: heightMm && heightMm >= 50 ? heightMm : existing?.heightMm ?? 1200,
      thicknessMm: parseNumber(raw.thicknessMm) ?? existing?.thicknessMm,
      finish: raw.finish ? normalizeFinish(raw.finish) : existing?.finish ?? 'Matte',
      lookAndFeel: raw.lookAndFeel?.trim() || existing?.lookAndFeel,
      materialType: raw.materialType?.trim() || existing?.materialType || 'Glazed Vitrified Porcelain',
      colorFamily: raw.colorFamily?.trim() || existing?.colorFamily,
      application: normalizeApplication(raw.application) ?? existing?.application,
      suitableSpaces: Array.isArray(raw.suitableSpaces)
        ? raw.suitableSpaces
        : typeof raw.suitableSpaces === 'string' && raw.suitableSpaces.trim()
        ? raw.suitableSpaces.split(/[;,|]/).map((s) => s.trim()).filter(Boolean)
        : existing?.suitableSpaces,
      pricePerSqFt: parseNumber(raw.pricePerSqFt) ?? existing?.pricePerSqFt ?? 0,
      tilesPerBox: parseNumber(raw.tilesPerBox) ?? existing?.tilesPerBox ?? 2,
      coveragePerBoxSqM: parseNumber(raw.coveragePerBoxSqM) ?? existing?.coveragePerBoxSqM,
      weightKg: parseNumber(raw.weightKg) ?? existing?.weightKg,
      patternKind: existing?.patternKind ?? 'white_marble',
      palette: existing?.palette ?? {
        base: '#EAE8E3',
        vein: '#9A9A95',
        secondary: '#D5D2CC',
      },
      defaultGroutColor: existing?.defaultGroutColor ?? '#E5DFD5',
      defaultGroutWidthMm: existing?.defaultGroutWidthMm ?? 2,
      description: raw.description?.trim() || existing?.description || '',
      originalImageUrl: surfaceImage?.url ?? existing?.originalImageUrl ?? raw.primaryImageUrl,
      images: images.length > 0 ? images : existing?.images,
      sourceUrl: raw.sourceUrl?.trim() || existing?.sourceUrl,
      lastSyncedAt: now,
      importStatus: existing ? 'updated' : 'imported',
      verificationStatus:
        existing?.verificationStatus === 'verified' ? 'verified' : 'unverified',
      usableFor3D: Boolean(surfaceImage?.url || existing?.originalImageUrl),
      isCustom: true,
      createdAt: existing?.createdAt ?? now,
    };

    if (existing) updatedCount++;
    else importedCount++;
    upsertedTiles.push(merged);
  }

  const entry: CatalogueImportHistoryEntry = {
    id: `imp_${Date.now()}`,
    sourceType,
    sourceName,
    timestamp: now,
    discoveredCount: records.length,
    importedCount,
    updatedCount,
    duplicateCount: duplicates.length,
    rejectedNonTileCount: rejectedNonTiles.length,
    failedCount: failedRecords.length,
    status: failedRecords.length > 0 ? 'partial' : 'completed',
  };

  return { entry, upsertedTiles, failedRecords, duplicates, rejectedNonTiles };
}

export function loadImportHistory(): CatalogueImportHistoryEntry[] {
  try {
    const raw = localStorage.getItem(IMPORT_HISTORY_KEY);
    return raw ? (JSON.parse(raw) as CatalogueImportHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveImportHistoryEntry(entry: CatalogueImportHistoryEntry): CatalogueImportHistoryEntry[] {
  const next = [entry, ...loadImportHistory()].slice(0, 50);
  try {
    localStorage.setItem(IMPORT_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function generateCatalogueQualityReport(
  tiles: TileProduct[],
  collections: TileCollection[],
  history: CatalogueImportHistoryEntry[]
): CatalogueDataQualityReport {
  const totalImages = tiles.reduce(
    (sum, t) => sum + (t.images?.length ?? (t.originalImageUrl ? 1 : 0)),
    0
  );
  const duplicatesDetected = history.reduce((sum, h) => sum + h.duplicateCount, 0);
  const failedImports = history.reduce((sum, h) => sum + h.failedCount, 0);

  return {
    generatedAt: new Date().toISOString(),
    totalCollections: collections.length,
    totalUniqueProducts: tiles.length,
    totalVerifiedProducts: tiles.filter((t) => t.verificationStatus === 'verified').length,
    totalImages,
    usable3DTextures: tiles.filter(
      (t) =>
        t.usableFor3D ||
        Boolean(t.originalImageUrl) ||
        Boolean(t.images?.some((i) => i.kind === 'surface'))
    ).length,
    missingImages: tiles.filter((t) => !t.originalImageUrl && (!t.images || t.images.length === 0))
      .length,
    missingDimensions: tiles.filter((t) => !t.widthMm || !t.heightMm).length,
    missingFinish: tiles.filter((t) => !t.finish).length,
    duplicatesDetected,
    failedImports,
  };
}
