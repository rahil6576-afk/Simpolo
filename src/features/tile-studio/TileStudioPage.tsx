import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Columns3,
  FileText,
  FolderPlus,
  Grid2x2,
  ImagePlus,
  Layers,
  Plus,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { StudioHeader } from '../../components/StudioHeader';
import { TILE_CATALOG } from '../../data/tileCatalog';
import {
  generatePbrMapsFromImageDataUrl,
  getTileThumbnailDataUrl,
  invalidateTileTextureCache,
  preloadTileImage,
} from '../../engine/materials/tileTextureEngine';
import { parseTileCataloguePdf } from '../../services/cataloguePdfParser';
import { useAppStore } from '../../store/useAppStore';
import type {
  ExtractedCatalogueTile,
  TileCategory,
  TileCollection,
  TileFinish,
  TileLayoutMode,
  TileProduct,
} from '../../types';
import { TileTexturePreview3D } from './TileTexturePreview3D';
import { CatalogueImporterPanel } from './CatalogueImporterPanel';

type StudioTab = 'library' | 'texture' | 'catalogue' | 'importer' | 'collections' | 'compare';

const ALL_CATEGORIES: TileCategory[] = [
  'Marble',
  'Ceramic & Porcelain',
  'Stone & Travertine',
  'Wood-Look',
  'Concrete & Industrial',
  'Terrazzo & Designer',
];

const ALL_FINISHES: TileFinish[] = ['Matte', 'Glossy', 'Satin', 'Textured'];
const ALL_LAYOUTS: { id: TileLayoutMode; label: string }[] = [
  { id: 'straight', label: 'Straight / Grid' },
  { id: 'diagonal', label: 'Diagonal (45°)' },
  { id: 'brick', label: 'Brick (50%)' },
  { id: 'running_bond', label: 'Running Bond (33%)' },
  { id: 'herringbone', label: 'Herringbone' },
  { id: 'basketweave', label: 'Basketweave' },
  { id: 'custom_offset', label: 'Custom Offset' },
];
const GROUT_COLORS = ['#F0EEE9', '#DCD6CA', '#B5AA99', '#8B8F92', '#4D5053', '#2B2C2E'];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export const TileStudioPage: React.FC = () => {
  const customTiles = useAppStore((s) => s.customTiles);
  const tileCollections = useAppStore((s) => s.tileCollections);
  const tileCatalogues = useAppStore((s) => s.tileCatalogues);
  const addCustomTilesBulk = useAppStore((s) => s.addCustomTilesBulk);
  const updateCustomTile = useAppStore((s) => s.updateCustomTile);
  const deleteCustomTile = useAppStore((s) => s.deleteCustomTile);
  const createCollection = useAppStore((s) => s.createCollection);
  const updateCollection = useAppStore((s) => s.updateCollection);
  const deleteCollection = useAppStore((s) => s.deleteCollection);
  const addCatalogueDocument = useAppStore((s) => s.addCatalogueDocument);
  const setPage = useAppStore((s) => s.setPage);
  const selectedRoomId = useAppStore((s) => s.selectedRoomId);
  const selectedSurfaceId = useAppStore((s) => s.selectedSurfaceId);
  const floorPlan = useAppStore((s) => s.floorPlan);
  const applyTileToSelectedSurface = useAppStore((s) => s.applyTileToSelectedSurface);
  const updateSelectedSurfaceSettings = useAppStore((s) => s.updateSelectedSurfaceSettings);

  const allTiles = useMemo(() => {
    const customIds = new Set(customTiles.map((t) => t.id));
    return [...customTiles, ...TILE_CATALOG.filter((t) => !customIds.has(t.id))];
  }, [customTiles]);
  const [tab, setTab] = useState<StudioTab>('library');
  const [selectedTileId, setSelectedTileId] = useState<string>(allTiles[0]?.id ?? '');
  const selectedTile = allTiles.find((t) => t.id === selectedTileId) ?? allTiles[0];

  // Library Filters
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'All' | TileCategory>('All');
  const [finishFilter, setFinishFilter] = useState<'All' | TileFinish>('All');
  const [sizeFilter, setSizeFilter] = useState('All');
  const [colorFilter, setColorFilter] = useState('All');
  const [mfgFilter, setMfgFilter] = useState('All');

  // Bulk Image Upload
  const bulkInputRef = useRef<HTMLInputElement>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadNotice, setUploadNotice] = useState('');

  // Texture Studio Preview State
  const [previewMode, setPreviewMode] = useState<'both' | 'plane' | 'sphere'>('both');
  const [previewLayout, setPreviewLayout] = useState<TileLayoutMode>('straight');
  const [previewGroutColor, setPreviewGroutColor] = useState('#E5DFD5');
  const [previewGroutWidth, setPreviewGroutWidth] = useState(2);
  const [previewPatternOffset, setPreviewPatternOffset] = useState(0.5);
  const [pbrBusy, setPbrBusy] = useState(false);

  // Catalogue PDF State
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const [pdfProgress, setPdfProgress] = useState<number | null>(null);
  const [extractedRows, setExtractedRows] = useState<ExtractedCatalogueTile[]>([]);
  const [lastPdfMeta, setLastPdfMeta] = useState<{ fileName: string; pageCount: number } | null>(null);

  // Collections State
  const [newColName, setNewColName] = useState('');
  const [newColMfg, setNewColMfg] = useState('');
  const [newColDesc, setNewColDesc] = useState('');

  // Comparison State
  const [compareIds, setCompareIds] = useState<string[]>(() =>
    allTiles.slice(0, 3).map((t) => t.id)
  );

  const uniqueSizes = useMemo(
    () => Array.from(new Set(allTiles.map((t) => `${t.widthMm}×${t.heightMm}`))),
    [allTiles]
  );
  const uniqueColors = useMemo(
    () => Array.from(new Set(allTiles.map((t) => t.colorFamily).filter(Boolean) as string[])),
    [allTiles]
  );
  const uniqueMfgs = useMemo(
    () => Array.from(new Set(allTiles.map((t) => t.manufacturer || t.brandSeries).filter(Boolean))),
    [allTiles]
  );

  const filteredTiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTiles.filter((t) => {
      if (catFilter !== 'All' && t.category !== catFilter) return false;
      if (finishFilter !== 'All' && t.finish !== finishFilter) return false;
      if (sizeFilter !== 'All' && `${t.widthMm}×${t.heightMm}` !== sizeFilter) return false;
      if (colorFilter !== 'All' && t.colorFamily !== colorFilter) return false;
      if (mfgFilter !== 'All' && (t.manufacturer || t.brandSeries) !== mfgFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        (t.sku ?? '').toLowerCase().includes(q) ||
        t.materialType.toLowerCase().includes(q) ||
        (t.manufacturer ?? t.brandSeries).toLowerCase().includes(q)
      );
    });
  }, [allTiles, search, catFilter, finishFilter, sizeFilter, colorFilter, mfgFilter]);

  const handleBulkUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const validExt = /\.(jpe?g|png|webp)$/i;
    const existingNames = new Set(allTiles.map((t) => t.name.toLowerCase()));
    const created: TileProduct[] = [];
    let skippedDupes = 0;

    setUploadProgress(0);
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!validExt.test(f.name)) continue;
      const baseName = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      if (existingNames.has(baseName.toLowerCase())) {
        skippedDupes++;
        continue;
      }
      existingNames.add(baseName.toLowerCase());
      const dataUrl = await fileToDataUrl(f);
      await preloadTileImage(dataUrl);
      const id = `tile_custom_${Date.now()}_${i}`;
      created.push({
        id,
        name: baseName || `Custom Tile ${customTiles.length + i + 1}`,
        sku: `TV-${String(customTiles.length + i + 101)}`,
        brandSeries: 'Custom Studio',
        manufacturer: '',
        category: 'Ceramic & Porcelain',
        widthMm: 600,
        heightMm: 600,
        thicknessMm: 9,
        finish: 'Matte',
        materialType: 'Porcelain',
        colorFamily: '',
        pricePerSqFt: 0,
        tilesPerBox: 4,
        patternKind: 'white_ceramic',
        palette: { base: '#ECEAE4', vein: '#CFCBC2', secondary: '#DDD9D0' },
        defaultGroutColor: '#E5DFD5',
        defaultGroutWidthMm: 2,
        description: '',
        originalImageUrl: dataUrl,
        textureConfig: {
          repeatX: 1,
          repeatY: 1,
          offsetX: 0,
          offsetY: 0,
          rotationDeg: 0,
          roughness: 0.55,
          bumpScale: 0.01,
          seamlessMode: false,
          pbrMapsGenerated: false,
        },
        isCustom: true,
        createdAt: new Date().toISOString(),
      });
      setUploadProgress(Math.round(((i + 1) / files.length) * 100));
    }

    if (created.length > 0) {
      addCustomTilesBulk(created);
      setSelectedTileId(created[0].id);
    }
    setUploadNotice(
      `Uploaded ${created.length} tile(s)${skippedDupes > 0 ? ` · skipped ${skippedDupes} duplicate(s)` : ''}.`
    );
    setTimeout(() => setUploadProgress(null), 1200);
  };

  const handleGeneratePbrMaps = async () => {
    if (!selectedTile?.originalImageUrl || !selectedTile.isCustom) return;
    setPbrBusy(true);
    try {
      const maps = await generatePbrMapsFromImageDataUrl(selectedTile.originalImageUrl);
      await Promise.all([preloadTileImage(maps.normalMapUrl), preloadTileImage(maps.bumpMapUrl)]);
      updateCustomTile(selectedTile.id, (t) => ({
        ...t,
        textureConfig: {
          repeatX: t.textureConfig?.repeatX ?? 1,
          repeatY: t.textureConfig?.repeatY ?? 1,
          offsetX: t.textureConfig?.offsetX ?? 0,
          offsetY: t.textureConfig?.offsetY ?? 0,
          rotationDeg: t.textureConfig?.rotationDeg ?? 0,
          roughness: maps.suggestedRoughness,
          bumpScale: t.textureConfig?.bumpScale ?? 0.014,
          seamlessMode: t.textureConfig?.seamlessMode ?? false,
          normalMapUrl: maps.normalMapUrl,
          bumpMapUrl: maps.bumpMapUrl,
          pbrMapsGenerated: true,
        },
      }));
      invalidateTileTextureCache(selectedTile.id);
    } finally {
      setPbrBusy(false);
    }
  };

  const handlePdfUpload = async (file: File | null) => {
    if (!file) return;
    setPdfProgress(5);
    const res = await parseTileCataloguePdf(file, (pct) => setPdfProgress(pct));
    setExtractedRows(res.products);
    setLastPdfMeta({ fileName: file.name, pageCount: res.pageCount });
    setPdfProgress(null);
  };

  const publishVerifiedCatalogueRows = async () => {
    const verified = extractedRows.filter((r) => r.verified);
    if (verified.length === 0) return;

    const colId = `col_${Date.now()}`;
    const newTiles: TileProduct[] = [];
    for (let i = 0; i < verified.length; i++) {
      const r = verified[i];
      if (r.imageDataUrl) await preloadTileImage(r.imageDataUrl);
      newTiles.push({
        id: `tile_cat_${Date.now()}_${i}`,
        name: r.name,
        sku: r.sku || undefined,
        brandSeries: r.collectionName || 'Catalogue Import',
        manufacturer: r.manufacturer || undefined,
        collectionId: colId,
        category: r.category,
        widthMm: r.widthMm ?? 600,
        heightMm: r.heightMm ?? 600,
        finish: r.finish ?? 'Matte',
        materialType: r.materialType || 'Porcelain',
        colorFamily: r.colorFamily,
        pricePerSqFt: r.pricePerSqFt ?? 0,
        tilesPerBox: 4,
        patternKind: 'white_ceramic',
        palette: { base: '#ECEAE4', vein: '#CFCBC2', secondary: '#DDD9D0' },
        defaultGroutColor: '#E5DFD5',
        defaultGroutWidthMm: 2,
        description: `Imported from ${lastPdfMeta?.fileName ?? 'PDF Catalogue'} (p.${r.pageNumber})`,
        originalImageUrl: r.imageDataUrl,
        textureConfig: {
          repeatX: 1,
          repeatY: 1,
          offsetX: 0,
          offsetY: 0,
          rotationDeg: 0,
          roughness: r.finish === 'Glossy' ? 0.16 : 0.62,
          bumpScale: 0.01,
          seamlessMode: false,
          pbrMapsGenerated: false,
        },
        isCustom: true,
        createdAt: new Date().toISOString(),
      });
    }

    addCustomTilesBulk(newTiles);
    createCollection({
      id: colId,
      name: verified[0].collectionName || lastPdfMeta?.fileName || 'Imported Collection',
      manufacturer: verified[0].manufacturer || '',
      description: `Imported from ${lastPdfMeta?.fileName ?? 'PDF'} (${verified.length} verified products)`,
      tileIds: newTiles.map((t) => t.id),
      createdAt: new Date().toISOString(),
    });
    if (lastPdfMeta) {
      addCatalogueDocument({
        id: `doc_${Date.now()}`,
        fileName: lastPdfMeta.fileName,
        pageCount: lastPdfMeta.pageCount,
        uploadedAt: new Date().toISOString(),
        extractedCount: extractedRows.length,
        publishedCount: verified.length,
      });
    }
    setExtractedRows((prev) => prev.filter((r) => !r.verified));
    setSelectedTileId(newTiles[0].id);
    setTab('library');
  };

  const applySelectedTileToPlanner = (tileId: string) => {
    applyTileToSelectedSurface(tileId);
    updateSelectedSurfaceSettings({
      layout: previewLayout,
      groutColor: previewGroutColor,
      groutWidthMm: previewGroutWidth,
      tileSpacingMm: previewGroutWidth,
      patternOffsetRatio: previewPatternOffset,
    });
    setPage('studio');
  };

  const selectedRoom = floorPlan.rooms.find((r) => r.id === selectedRoomId);

  return (
    <div className="h-screen flex flex-col bg-[#F4F3EE] text-[#202A2A] overflow-hidden">
      <StudioHeader
        stage="studio"
        saveStatus="Tile Studio"
        extraActions={
          <button
            onClick={() => setPage('studio')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#E3E5E0] bg-white text-xs text-[#202A2A] hover:border-[#202B30] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to 3D Planner
          </button>
        }
        primaryAction={
          selectedTile && (
            <button
              onClick={() => applySelectedTileToPlanner(selectedTile.id)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C9B70] transition-colors cursor-pointer"
            >
              Apply to {selectedSurfaceId.startsWith('wall::') ? 'Wall' : selectedRoom?.name ?? 'Room'}
            </button>
          )
        }
      />

      {/* Sub-navigation bar */}
      <div className="bg-white border-b border-[#E3E5E0] px-5 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-1">
          {[
            { id: 'library', label: 'Tile Library', icon: Grid2x2 },
            { id: 'texture', label: 'Texture Studio', icon: Sliders },
            { id: 'catalogue', label: 'PDF Catalogue Import', icon: FileText },
            { id: 'importer', label: 'Importer & Audit', icon: Sparkles },
            { id: 'collections', label: 'Collections', icon: Layers },
            { id: 'compare', label: `Compare (${compareIds.length})`, icon: Columns3 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as StudioTab)}
                className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#202B30] text-[#202A2A]'
                    : 'border-transparent text-[#78827D] hover:text-[#202A2A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 py-1.5">
          <input
            ref={bulkInputRef}
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.webp"
            className="hidden"
            onChange={(e) => void handleBulkUpload(e.target.files)}
          />
          <button
            onClick={() => bulkInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2C9B70] text-white text-xs font-medium hover:bg-[#24825D] cursor-pointer"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Upload Tile Images
          </button>
        </div>
      </div>

      {uploadProgress !== null && (
        <div className="bg-[#202B30] text-white px-5 py-1.5 text-xs flex items-center justify-between">
          <span>Processing tile images...</span>
          <span className="font-mono-tech">{uploadProgress}%</span>
        </div>
      )}
      {uploadNotice && (
        <div className="bg-[#2C9B70]/10 border-b border-[#2C9B70]/25 text-[#202A2A] px-5 py-1.5 text-xs flex items-center justify-between">
          <span>{uploadNotice}</span>
          <button onClick={() => setUploadNotice('')} className="text-[#78827D] hover:text-[#202A2A] cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-hidden flex">
        {tab === 'library' && (
          <>
            {/* Left/Center: Filters + Product Grid */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="bg-white border border-[#E3E5E0] rounded-xl p-3.5 flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-[#78827D] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search tile name, SKU, material, manufacturer..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E3E5E0] bg-[#F4F3EE] focus:bg-white focus:outline-none"
                  />
                </div>
                <select
                  value={catFilter}
                  onChange={(e) => setCatFilter(e.target.value as 'All' | TileCategory)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E3E5E0] bg-[#F4F3EE]"
                >
                  <option value="All">All Categories</option>
                  {ALL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={finishFilter}
                  onChange={(e) => setFinishFilter(e.target.value as 'All' | TileFinish)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E3E5E0] bg-[#F4F3EE]"
                >
                  <option value="All">All Finishes</option>
                  {ALL_FINISHES.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
                <select
                  value={sizeFilter}
                  onChange={(e) => setSizeFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E3E5E0] bg-[#F4F3EE]"
                >
                  <option value="All">All Sizes</option>
                  {uniqueSizes.map((s) => (
                    <option key={s} value={s}>{s} mm</option>
                  ))}
                </select>
                {uniqueColors.length > 0 && (
                  <select
                    value={colorFilter}
                    onChange={(e) => setColorFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E3E5E0] bg-[#F4F3EE]"
                  >
                    <option value="All">All Colours</option>
                    {uniqueColors.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                )}
                <select
                  value={mfgFilter}
                  onChange={(e) => setMfgFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-[#E3E5E0] bg-[#F4F3EE]"
                >
                  <option value="All">All Brands</option>
                  {uniqueMfgs.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
                {filteredTiles.map((tile) => {
                  const isSel = tile.id === selectedTile?.id;
                  const inCompare = compareIds.includes(tile.id);
                  const previewUrl = tile.originalImageUrl || getTileThumbnailDataUrl(tile);
                  return (
                    <div
                      key={tile.id}
                      onClick={() => setSelectedTileId(tile.id)}
                      className={`bg-white rounded-xl border p-3 transition-all cursor-pointer flex flex-col ${
                        isSel
                          ? 'border-[#3978D5] ring-2 ring-[#3978D5]/15'
                          : 'border-[#E3E5E0] hover:border-[#202B30]/40'
                      }`}
                    >
                      <div className="aspect-square rounded-lg overflow-hidden bg-[#F4F3EE] mb-2.5 relative">
                        <img
                          src={previewUrl}
                          alt={tile.name}
                          className="w-full h-full object-cover"
                        />
                        {tile.isCustom && (
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#202B30]/85 text-white text-[9.5px] font-medium">
                            Uploaded
                          </span>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setCompareIds((prev) =>
                              prev.includes(tile.id)
                                ? prev.filter((id) => id !== tile.id)
                                : prev.length < 4
                                  ? [...prev, tile.id]
                                  : prev
                            );
                          }}
                          className={`absolute top-2 right-2 px-1.5 py-0.5 rounded text-[9.5px] font-medium border cursor-pointer ${
                            inCompare
                              ? 'bg-[#3978D5] text-white border-[#3978D5]'
                              : 'bg-white/90 text-[#202A2A] border-[#E3E5E0]'
                          }`}
                        >
                          {inCompare ? 'Compared' : '+ Compare'}
                        </button>
                      </div>
                      <div className="text-xs font-medium text-[#202A2A] truncate">{tile.name}</div>
                      <div className="text-[10.5px] text-[#78827D] truncate mt-0.5">
                        {tile.sku ? `${tile.sku} · ` : ''}{tile.widthMm}×{tile.heightMm}mm · {tile.finish}
                      </div>
                      <div className="mt-2 pt-2 border-t border-[#E3E5E0] flex items-center justify-between text-[10.5px]">
                        <span className="text-[#78827D] truncate">{tile.materialType}</span>
                        {tile.pricePerSqFt > 0 && (
                          <span className="font-mono-tech font-medium text-[#202A2A]">
                            ₹{tile.pricePerSqFt}/sq.ft
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Inspector: Product Specifications Editor */}
            {selectedTile && (
              <aside className="w-96 border-l border-[#E3E5E0] bg-white overflow-y-auto p-4 space-y-3.5 shrink-0">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#78827D]">
                      Tile Specification
                    </div>
                    <h3 className="text-sm font-semibold text-[#202A2A]">{selectedTile.name}</h3>
                  </div>
                  {selectedTile.isCustom && (
                    <button
                      onClick={() => deleteCustomTile(selectedTile.id)}
                      className="p-1.5 rounded-md text-[#D95C58] hover:bg-[#D95C58]/10 cursor-pointer"
                      title="Delete custom tile"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="h-36 rounded-lg overflow-hidden border border-[#E3E5E0] bg-[#F4F3EE]">
                  <img
                    src={selectedTile.originalImageUrl || getTileThumbnailDataUrl(selectedTile)}
                    alt={selectedTile.name}
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={() => setTab('texture')}
                    className="flex-1 py-1.5 px-2.5 rounded-md border border-[#E3E5E0] text-xs font-medium hover:bg-[#F4F3EE] cursor-pointer"
                  >
                    Open in Texture Studio
                  </button>
                  <button
                    onClick={() => applySelectedTileToPlanner(selectedTile.id)}
                    className="flex-1 py-1.5 px-2.5 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C9B70] cursor-pointer"
                  >
                    Apply to 3D
                  </button>
                </div>

                <div className="space-y-2.5 text-xs">
                    <div>
                      <label className="block text-[10.5px] text-[#78827D] mb-1">Tile Name</label>
                      <input
                        type="text"
                        value={selectedTile.name}
                        onChange={(e) =>
                          updateCustomTile(selectedTile.id, (t) => ({ ...t, name: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-[#78827D] mb-1">SKU / Code</label>
                        <input
                          type="text"
                          value={selectedTile.sku ?? ''}
                          onChange={(e) =>
                            updateCustomTile(selectedTile.id, (t) => ({ ...t, sku: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-[#78827D] mb-1">Manufacturer</label>
                        <input
                          type="text"
                          value={selectedTile.manufacturer ?? ''}
                          onChange={(e) =>
                            updateCustomTile(selectedTile.id, (t) => ({
                              ...t,
                              manufacturer: e.target.value,
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-[#78827D] mb-1">Width (mm)</label>
                        <input
                          type="number"
                          value={selectedTile.widthMm}
                          onChange={(e) => {
                            const v = Math.max(50, Number(e.target.value) || 600);
                            updateCustomTile(selectedTile.id, (t) => ({ ...t, widthMm: v }));
                            invalidateTileTextureCache(selectedTile.id);
                          }}
                          className="w-full px-2 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE] font-mono-tech"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-[#78827D] mb-1">Height (mm)</label>
                        <input
                          type="number"
                          value={selectedTile.heightMm}
                          onChange={(e) => {
                            const v = Math.max(50, Number(e.target.value) || 600);
                            updateCustomTile(selectedTile.id, (t) => ({ ...t, heightMm: v }));
                            invalidateTileTextureCache(selectedTile.id);
                          }}
                          className="w-full px-2 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE] font-mono-tech"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-[#78827D] mb-1">Thick (mm)</label>
                        <input
                          type="number"
                          value={selectedTile.thicknessMm ?? 9}
                          onChange={(e) =>
                            updateCustomTile(selectedTile.id, (t) => ({
                              ...t,
                              thicknessMm: Number(e.target.value) || 9,
                            }))
                          }
                          className="w-full px-2 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE] font-mono-tech"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-[#78827D] mb-1">Category</label>
                        <select
                          value={selectedTile.category}
                          onChange={(e) =>
                            updateCustomTile(selectedTile.id, (t) => ({
                              ...t,
                              category: e.target.value as TileCategory,
                            }))
                          }
                          className="w-full px-2 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
                        >
                          {ALL_CATEGORIES.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-[#78827D] mb-1">Finish</label>
                        <select
                          value={selectedTile.finish}
                          onChange={(e) => {
                            updateCustomTile(selectedTile.id, (t) => ({
                              ...t,
                              finish: e.target.value as TileFinish,
                            }));
                            invalidateTileTextureCache(selectedTile.id);
                          }}
                          className="w-full px-2 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
                        >
                          {ALL_FINISHES.map((f) => (
                            <option key={f} value={f}>{f}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-[#78827D] mb-1">Material Type</label>
                        <input
                          type="text"
                          value={selectedTile.materialType}
                          onChange={(e) =>
                            updateCustomTile(selectedTile.id, (t) => ({
                              ...t,
                              materialType: e.target.value,
                            }))
                          }
                          className="w-full px-2 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-[#78827D] mb-1">Colour</label>
                        <input
                          type="text"
                          value={selectedTile.colorFamily ?? ''}
                          onChange={(e) =>
                            updateCustomTile(selectedTile.id, (t) => ({
                              ...t,
                              colorFamily: e.target.value,
                            }))
                          }
                          className="w-full px-2 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10.5px] text-[#78827D] mb-1">
                        Price per sq.ft (optional)
                      </label>
                      <input
                        type="number"
                        value={selectedTile.pricePerSqFt}
                        onChange={(e) =>
                          updateCustomTile(selectedTile.id, (t) => ({
                            ...t,
                            pricePerSqFt: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE] font-mono-tech"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] text-[#78827D] mb-1">Description</label>
                      <textarea
                        rows={2}
                        value={selectedTile.description}
                        onChange={(e) =>
                          updateCustomTile(selectedTile.id, (t) => ({
                            ...t,
                            description: e.target.value,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
                      />
                    </div>
                  </div>
              </aside>
            )}
          </>
        )}

        {tab === 'texture' && selectedTile && (
          <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 space-y-4">
              <div className="bg-white border border-[#E3E5E0] rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-[#202A2A]">
                      3D Material & Plane Preview — {selectedTile.name}
                    </h2>
                    <p className="text-[11px] text-[#78827D]">
                      Physically scaled to {selectedTile.widthMm}×{selectedTile.heightMm} mm
                    </p>
                  </div>
                  <div className="flex rounded-lg border border-[#E3E5E0] overflow-hidden text-xs">
                    {(['both', 'plane', 'sphere'] as const).map((m) => (
                      <button
                        key={m}
                        onClick={() => setPreviewMode(m)}
                        className={`px-2.5 py-1 capitalize cursor-pointer ${
                          previewMode === m ? 'bg-[#202B30] text-white' : 'bg-white text-[#78827D]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
                <TileTexturePreview3D
                  tile={selectedTile}
                  layout={previewLayout}
                  groutColor={previewGroutColor}
                  groutWidthMm={previewGroutWidth}
                  rotationDeg={selectedTile.textureConfig?.rotationDeg ?? 0}
                  offsetX={selectedTile.textureConfig?.offsetX ?? 0}
                  offsetY={selectedTile.textureConfig?.offsetY ?? 0}
                  patternOffsetRatio={previewPatternOffset}
                  mode={previewMode}
                />
              </div>

              {selectedTile.isCustom && (
                <div className="bg-white border border-[#E3E5E0] rounded-xl p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-[#202A2A]">
                      Optional PBR Map Processing (Normal & Bump)
                    </div>
                    <p className="text-[11px] text-[#78827D]">
                      {selectedTile.textureConfig?.pbrMapsGenerated
                        ? 'Sobel Normal & Height maps generated and active.'
                        : 'Single photo active. Optionally generate Sobel Normal & Bump maps for surface relief.'}
                    </p>
                  </div>
                  <button
                    disabled={!selectedTile.originalImageUrl || pbrBusy}
                    onClick={() => void handleGeneratePbrMaps()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C9B70] disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {pbrBusy ? 'Generating...' : 'Generate Normal & Bump Maps'}
                  </button>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-white border border-[#E3E5E0] rounded-xl p-4 space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#78827D]">
                Laying Pattern & Texture Controls
              </h3>

              <div>
                <label className="block text-[11px] text-[#78827D] mb-1.5">Laying Pattern</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {ALL_LAYOUTS.map((l) => (
                    <button
                      key={l.id}
                      onClick={() => setPreviewLayout(l.id)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs text-left cursor-pointer ${
                        previewLayout === l.id
                          ? 'border-[#3978D5] bg-[#3978D5]/10 text-[#202A2A] font-medium'
                          : 'border-[#E3E5E0] text-[#78827D]'
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>

              {previewLayout === 'custom_offset' && (
                <div>
                  <label className="block text-[11px] text-[#78827D] mb-1">
                    Pattern Row Offset ({Math.round(previewPatternOffset * 100)}%)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={0.9}
                    step={0.05}
                    value={previewPatternOffset}
                    onChange={(e) => setPreviewPatternOffset(Number(e.target.value))}
                    className="w-full"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#78827D] mb-1">
                    Grout / Spacing ({previewGroutWidth} mm)
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    step={0.5}
                    value={previewGroutWidth}
                    onChange={(e) => setPreviewGroutWidth(Number(e.target.value))}
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#78827D] mb-1">Grout Colour</label>
                  <div className="flex gap-1.5">
                    {GROUT_COLORS.map((c) => (
                      <button
                        key={c}
                        onClick={() => setPreviewGroutColor(c)}
                        style={{ backgroundColor: c }}
                        className={`w-6 h-6 rounded-full border cursor-pointer ${
                          previewGroutColor === c ? 'ring-2 ring-[#3978D5]' : 'border-[#E3E5E0]'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {selectedTile.isCustom && (
                <div className="pt-3 border-t border-[#E3E5E0] space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#78827D]">Seamless Mirrored Tiling</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedTile.textureConfig?.seamlessMode)}
                      onChange={(e) => {
                        updateCustomTile(selectedTile.id, (t) => ({
                          ...t,
                          textureConfig: {
                            ...(t.textureConfig ?? {
                              repeatX: 1,
                              repeatY: 1,
                              offsetX: 0,
                              offsetY: 0,
                              rotationDeg: 0,
                              roughness: 0.55,
                              bumpScale: 0.01,
                              seamlessMode: false,
                            }),
                            seamlessMode: e.target.checked,
                          },
                        }));
                        invalidateTileTextureCache(selectedTile.id);
                      }}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#78827D]">
                      Roughness ({(selectedTile.textureConfig?.roughness ?? 0.55).toFixed(2)})
                    </label>
                    <input
                      type="range"
                      min={0.08}
                      max={0.95}
                      step={0.02}
                      value={selectedTile.textureConfig?.roughness ?? 0.55}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateCustomTile(selectedTile.id, (t) => ({
                          ...t,
                          textureConfig: {
                            ...(t.textureConfig ?? {
                              repeatX: 1,
                              repeatY: 1,
                              offsetX: 0,
                              offsetY: 0,
                              rotationDeg: 0,
                              roughness: val,
                              bumpScale: 0.01,
                              seamlessMode: false,
                            }),
                            roughness: val,
                          },
                        }));
                        invalidateTileTextureCache(selectedTile.id);
                      }}
                      className="w-full"
                    />
                  </div>
                </div>
              )}

              <button
                onClick={() => applySelectedTileToPlanner(selectedTile.id)}
                className="w-full py-2.5 rounded-lg bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C9B70] cursor-pointer"
              >
                Apply Tile & Pattern to 3D Planner
              </button>
            </div>
          </div>
        )}

        {tab === 'catalogue' && (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="bg-white border border-[#E3E5E0] rounded-xl p-5 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#202A2A]">
                  PDF Tile Catalogue Import & Review
                </h2>
                <p className="text-xs text-[#78827D]">
                  Extracts tile swatches, names, SKUs, dimensions, and finishes for administrator verification before publishing.
                </p>
              </div>
              <div>
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept=".pdf"
                  className="hidden"
                  onChange={(e) => void handlePdfUpload(e.target.files?.[0] ?? null)}
                />
                <button
                  onClick={() => pdfInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C9B70] cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload PDF Catalogue
                </button>
              </div>
            </div>

            {pdfProgress !== null && (
              <div className="bg-white border border-[#E3E5E0] rounded-xl p-4 text-xs">
                Extracting catalogue pages... {pdfProgress}%
              </div>
            )}

            {extractedRows.length > 0 && (
              <div className="bg-white border border-[#E3E5E0] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#202A2A]">
                    Review Extracted Tiles ({extractedRows.filter((r) => r.verified).length} / {extractedRows.length} selected)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExtractedRows((prev) => prev.map((r) => ({ ...r, verified: true })))
                      }
                      className="px-2.5 py-1 rounded-md border border-[#E3E5E0] bg-white text-[11px] font-medium text-[#202A2A] hover:bg-[#F4F3EE] cursor-pointer"
                    >
                      Select All Tiles
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setExtractedRows((prev) => prev.map((r) => ({ ...r, verified: false })))
                      }
                      className="px-2.5 py-1 rounded-md border border-[#E3E5E0] bg-white text-[11px] font-medium text-[#78827D] hover:bg-[#F4F3EE] cursor-pointer"
                    >
                      Clear
                    </button>
                    <button
                      onClick={() => void publishVerifiedCatalogueRows()}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2C9B70] text-white text-xs font-medium hover:bg-[#24825D] cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Publish Selected Tiles
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {extractedRows.map((row) => (
                    <div
                      key={row.tempId}
                      className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-lg border border-[#E3E5E0] bg-[#F4F3EE] text-xs"
                    >
                      <div className="col-span-1">
                        {row.imageDataUrl && (
                          <img
                            src={row.imageDataUrl}
                            alt={row.name}
                            className="w-12 h-12 rounded object-cover border border-[#E3E5E0]"
                          />
                        )}
                      </div>
                      <input
                        className="col-span-3 px-2 py-1 rounded border border-[#E3E5E0] bg-white"
                        value={row.name}
                        onChange={(e) =>
                          setExtractedRows((prev) =>
                            prev.map((r) => (r.tempId === row.tempId ? { ...r, name: e.target.value } : r))
                          )
                        }
                      />
                      <input
                        className="col-span-2 px-2 py-1 rounded border border-[#E3E5E0] bg-white"
                        placeholder="SKU"
                        value={row.sku}
                        onChange={(e) =>
                          setExtractedRows((prev) =>
                            prev.map((r) => (r.tempId === row.tempId ? { ...r, sku: e.target.value } : r))
                          )
                        }
                      />
                      <input
                        type="number"
                        className="col-span-1 px-2 py-1 rounded border border-[#E3E5E0] bg-white font-mono-tech"
                        placeholder="W mm"
                        value={row.widthMm ?? ''}
                        onChange={(e) =>
                          setExtractedRows((prev) =>
                            prev.map((r) =>
                              r.tempId === row.tempId ? { ...r, widthMm: Number(e.target.value) || undefined } : r
                            )
                          )
                        }
                      />
                      <input
                        type="number"
                        className="col-span-1 px-2 py-1 rounded border border-[#E3E5E0] bg-white font-mono-tech"
                        placeholder="H mm"
                        value={row.heightMm ?? ''}
                        onChange={(e) =>
                          setExtractedRows((prev) =>
                            prev.map((r) =>
                              r.tempId === row.tempId ? { ...r, heightMm: Number(e.target.value) || undefined } : r
                            )
                          )
                        }
                      />
                      <select
                        className="col-span-2 px-2 py-1 rounded border border-[#E3E5E0] bg-white"
                        value={row.finish ?? ''}
                        onChange={(e) =>
                          setExtractedRows((prev) =>
                            prev.map((r) =>
                              r.tempId === row.tempId
                                ? { ...r, finish: (e.target.value || undefined) as TileFinish | undefined }
                                : r
                            )
                          )
                        }
                      >
                        <option value="">Finish?</option>
                        {ALL_FINISHES.map((f) => (
                          <option key={f} value={f}>{f}</option>
                        ))}
                      </select>
                      <label className="col-span-2 flex items-center gap-1.5 cursor-pointer font-medium">
                        <input
                          type="checkbox"
                          checked={row.verified}
                          onChange={(e) =>
                            setExtractedRows((prev) =>
                              prev.map((r) =>
                                r.tempId === row.tempId ? { ...r, verified: e.target.checked } : r
                              )
                            )
                          }
                        />
                        Verified (p.{row.pageNumber})
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tileCatalogues.length > 0 && (
              <div className="bg-white border border-[#E3E5E0] rounded-xl p-4">
                <div className="text-xs font-semibold mb-2">Imported Catalogue Documents</div>
                <div className="space-y-1.5 text-xs">
                  {tileCatalogues.map((doc) => (
                    <div key={doc.id} className="flex justify-between py-1 border-b border-[#E3E5E0]/60">
                      <span>{doc.fileName} ({doc.pageCount} pages)</span>
                      <span className="text-[#2C9B70]">{doc.publishedCount} published</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'importer' && (
          <CatalogueImporterPanel
            allTiles={allTiles}
            collections={tileCollections}
            onUpsertTiles={async (tiles) => {
              addCustomTilesBulk(tiles);
            }}
            onOpenLibrary={() => setTab('library')}
          />
        )}

        {tab === 'collections' && (
          <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 bg-white border border-[#E3E5E0] rounded-xl p-4 space-y-3 h-fit">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <FolderPlus className="w-4 h-4 text-[#2C9B70]" />
                Create Collection
              </div>
              <input
                type="text"
                placeholder="Collection Name"
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
              />
              <input
                type="text"
                placeholder="Manufacturer / Brand"
                value={newColMfg}
                onChange={(e) => setNewColMfg(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
              />
              <textarea
                rows={2}
                placeholder="Description"
                value={newColDesc}
                onChange={(e) => setNewColDesc(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#E3E5E0] bg-[#F4F3EE]"
              />
              <button
                onClick={() => {
                  if (!newColName.trim()) return;
                  const col: TileCollection = {
                    id: `col_${Date.now()}`,
                    name: newColName.trim(),
                    manufacturer: newColMfg.trim(),
                    description: newColDesc.trim(),
                    tileIds: selectedTile ? [selectedTile.id] : [],
                    createdAt: new Date().toISOString(),
                  };
                  createCollection(col);
                  setNewColName('');
                  setNewColMfg('');
                  setNewColDesc('');
                }}
                className="w-full py-2 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C9B70] cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Save Collection
              </button>
            </div>

            <div className="lg:col-span-8 space-y-3">
              {tileCollections.length === 0 ? (
                <div className="bg-white border border-[#E3E5E0] rounded-xl p-8 text-center text-xs text-[#78827D]">
                  No custom collections yet. Create a collection or import a PDF catalogue.
                </div>
              ) : (
                tileCollections.map((col) => (
                  <div key={col.id} className="bg-white border border-[#E3E5E0] rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-semibold text-[#202A2A]">{col.name}</div>
                        <div className="text-[11px] text-[#78827D]">
                          {col.manufacturer || 'Studio Collection'} · {col.tileIds.length} tile(s)
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {selectedTile && !col.tileIds.includes(selectedTile.id) && (
                          <button
                            onClick={() =>
                              updateCollection(col.id, (c) => ({
                                ...c,
                                tileIds: [...c.tileIds, selectedTile.id],
                              }))
                            }
                            className="px-2.5 py-1 rounded border border-[#E3E5E0] text-xs hover:bg-[#F4F3EE] cursor-pointer"
                          >
                            + Add "{selectedTile.name}"
                          </button>
                        )}
                        <button
                          onClick={() => deleteCollection(col.id)}
                          className="p-1.5 rounded text-[#D95C58] hover:bg-[#D95C58]/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'compare' && (
          <div className="flex-1 overflow-y-auto p-5">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {compareIds
                .map((id) => allTiles.find((t) => t.id === id))
                .filter((t): t is TileProduct => Boolean(t))
                .map((tile) => (
                  <div
                    key={tile.id}
                    className="bg-white border border-[#E3E5E0] rounded-xl p-4 space-y-3 flex flex-col"
                  >
                    <div className="aspect-square rounded-lg overflow-hidden bg-[#F4F3EE]">
                      <img
                        src={tile.originalImageUrl || getTileThumbnailDataUrl(tile)}
                        alt={tile.name}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="text-sm font-semibold text-[#202A2A]">{tile.name}</div>
                    <div className="text-xs text-[#78827D] space-y-1 flex-1">
                      <div>Size: {tile.widthMm} × {tile.heightMm} mm</div>
                      <div>Finish: {tile.finish}</div>
                      <div>Material: {tile.materialType}</div>
                      {tile.colorFamily && <div>Colour: {tile.colorFamily}</div>}
                      {tile.pricePerSqFt > 0 && <div>Price: ₹{tile.pricePerSqFt}/sq.ft</div>}
                    </div>
                    <button
                      onClick={() => applySelectedTileToPlanner(tile.id)}
                      className="w-full py-2 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C9B70] cursor-pointer"
                    >
                      Preview on {selectedRoom?.name ?? 'Room'} in 3D
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
