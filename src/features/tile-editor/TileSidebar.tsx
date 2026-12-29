import React, { useMemo, useState } from 'react';
import { Check, Layers, RotateCw, Search, Sparkles, Undo2 } from 'lucide-react';
import { getTileById, TILE_CATALOG } from '../../data/tileCatalog';
import { getTileThumbnailDataUrl } from '../../engine/materials/tileTextureEngine';
import { useAppStore } from '../../store/useAppStore';
import type { TileCategory, TileFinish, TileLayoutMode } from '../../types';

const CATEGORIES: ('All' | TileCategory)[] = [
  'All',
  'Marble',
  'Ceramic & Porcelain',
  'Stone & Travertine',
  'Wood-Look',
  'Concrete & Industrial',
  'Terrazzo & Designer',
];

const FINISHES: ('All' | TileFinish)[] = ['All', 'Matte', 'Glossy', 'Satin', 'Textured'];
const GROUT_SWATCHES = ['#F0EEE9', '#DCD6CA', '#B5AA99', '#8B8F92', '#4D5053', '#2B2C2E'];

export const TileSidebar: React.FC = () => {
  const selectedSurfaceId = useAppStore((s) => s.selectedSurfaceId);
  const selectedRoomId = useAppStore((s) => s.selectedRoomId);
  const selectSurface = useAppStore((s) => s.selectSurface);
  const floorPlan = useAppStore((s) => s.floorPlan);
  const surfaceAssignments = useAppStore((s) => s.surfaceAssignments);
  const applyTileToSelectedSurface = useAppStore((s) => s.applyTileToSelectedSurface);
  const applyTileToAllFloors = useAppStore((s) => s.applyTileToAllFloors);
  const updateSelectedSurfaceSettings = useAppStore((s) => s.updateSelectedSurfaceSettings);
  const resetSelectedSurface = useAppStore((s) => s.resetSelectedSurface);
  const customTiles = useAppStore((s) => s.customTiles);
  const setPage = useAppStore((s) => s.setPage);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'All' | TileCategory>('All');
  const [finishFilter, setFinishFilter] = useState<'All' | TileFinish>('All');
  const [activeTab, setActiveTab] = useState<'catalog' | 'settings'>('catalog');

  const currentAssignment = surfaceAssignments[selectedSurfaceId];
  const currentTile = currentAssignment ? getTileById(currentAssignment.tileId) : null;

  const isWallSurface = selectedSurfaceId.startsWith('wall::');
  const selectedRoom = floorPlan.rooms.find((r) => r.id === selectedRoomId);
  const surfaceLabel = isWallSurface
    ? `Wall (${selectedSurfaceId.replace('wall::', '')})`
    : `${selectedRoom?.name ?? 'Room'} Floor`;

  const filteredTiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const customIds = new Set(customTiles.map((t) => t.id));
    const all = [...customTiles, ...TILE_CATALOG.filter((t) => !customIds.has(t.id))];
    return all.filter((t) => {
      if (category !== 'All' && t.category !== category) return false;
      if (finishFilter !== 'All' && t.finish !== finishFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        (t.sku ?? '').toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.materialType.toLowerCase().includes(q) ||
        `${t.widthMm}x${t.heightMm}`.includes(q)
      );
    });
  }, [customTiles, search, category, finishFilter]);

  return (
    <aside className="w-full lg:w-90 border-t lg:border-t-0 lg:border-l border-[#E5E5E2] bg-white flex flex-col h-full overflow-hidden">
      {/* Header: Active Surface + Tabs */}
      <div className="p-3.5 border-b border-[#E5E5E2] space-y-2.5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#C8102E]">
              Active Surface
            </div>
            <div className="text-sm font-semibold text-black truncate">{surfaceLabel}</div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setPage('tile-studio')}
              className="text-[10px] uppercase tracking-[0.08em] text-black hover:bg-[#F6F6F3] font-semibold px-2.5 py-1 rounded-[2px] border border-[#D4D4D0] cursor-pointer"
              title="Open Tile Studio"
            >
              Tile Studio
            </button>
            {currentTile && (
              <button
                onClick={resetSelectedSurface}
                className="flex items-center gap-1 text-[10px] uppercase tracking-[0.06em] text-[#76767A] hover:text-black px-2 py-1 rounded-[2px] border border-[#E5E5E2] cursor-pointer"
                title="Reset selected surface"
              >
                <Undo2 className="w-3 h-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 bg-[#F6F6F3] p-0.5 rounded-[2px] border border-[#E5E5E2]">
          <button
            onClick={() => {
              if (selectedRoom) selectSurface(`${selectedRoom.id}::floor`);
            }}
            className={`py-1.5 text-[10px] uppercase tracking-[0.08em] font-semibold rounded-[1px] transition-colors cursor-pointer ${
              !isWallSurface
                ? 'bg-black text-white'
                : 'text-[#76767A] hover:text-black'
            }`}
          >
            Floor Tiles
          </button>
          <button
            onClick={() => {
              const firstWall = selectedRoom?.wallIds[0] ?? floorPlan.walls[0]?.id;
              if (firstWall && !isWallSurface) selectSurface(`wall::${firstWall}`);
            }}
            className={`py-1.5 text-[10px] uppercase tracking-[0.08em] font-semibold rounded-[1px] transition-colors cursor-pointer ${
              isWallSurface
                ? 'bg-black text-white'
                : 'text-[#76767A] hover:text-black'
            }`}
          >
            Wall Tiles
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 bg-[#F6F6F3] p-0.5 rounded-[2px] border border-[#E5E5E2]">
          <button
            onClick={() => setActiveTab('catalog')}
            className={`py-1.5 text-[11px] font-medium rounded-[1px] transition-colors cursor-pointer ${
              activeTab === 'catalog'
                ? 'bg-white text-black font-semibold'
                : 'text-[#76767A] hover:text-black'
            }`}
          >
            Catalogue ({TILE_CATALOG.length})
          </button>
          <button
            onClick={() => setActiveTab('settings')}
            className={`py-1.5 text-[11px] font-medium rounded-[1px] transition-colors cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-white text-black font-semibold'
                : 'text-[#76767A] hover:text-black'
            }`}
          >
            Layout & Grout
          </button>
        </div>
      </div>

      {activeTab === 'catalog' ? (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Search, Category & Finish Filters */}
          <div className="p-3 space-y-2 border-b border-[#E3E5E0]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#78827D] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search marble, 600x1200, oak..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F6F6F3] border border-[#E5E5E2] rounded-[2px] focus:outline-none focus:bg-white focus:border-black"
              />
            </div>

            <div className="flex gap-1 overflow-x-auto pb-0.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1 rounded-[2px] text-[10px] uppercase tracking-[0.04em] whitespace-nowrap border transition-colors cursor-pointer ${
                    category === cat
                      ? 'bg-black text-white border-black font-semibold'
                      : 'bg-[#F6F6F3] text-[#464649] border-[#E5E5E2] hover:border-black hover:text-black'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex gap-1 overflow-x-auto">
              {FINISHES.map((fin) => (
                <button
                  key={fin}
                  onClick={() => setFinishFilter(fin)}
                  className={`px-2 py-0.5 rounded-[2px] text-[10px] whitespace-nowrap border transition-colors cursor-pointer ${
                    finishFilter === fin
                      ? 'bg-black text-white border-black font-medium'
                      : 'bg-white text-[#76767A] border-[#E5E5E2] hover:text-black'
                  }`}
                >
                  {fin === 'All' ? 'All Finishes' : fin}
                </button>
              ))}
            </div>
          </div>

          {/* Product Grid */}
          <div className="flex-1 overflow-y-auto p-3 grid grid-cols-2 gap-2.5 content-start">
            {filteredTiles.map((tile) => {
              const isSelected = currentAssignment?.tileId === tile.id;
              const thumbUrl = getTileThumbnailDataUrl(tile);
              const pricePerSqM = Math.round(tile.pricePerSqFt * 10.7639);
              return (
                <button
                  key={tile.id}
                  onClick={() => applyTileToSelectedSurface(tile.id)}
                  className={`text-left rounded-[2px] border p-2 transition-all cursor-pointer group ${
                    isSelected
                      ? 'border-black bg-[#F6F6F3] ring-1 ring-black'
                      : 'border-[#E5E5E2] bg-white hover:border-[#464649]'
                  }`}
                >
                  <div className="relative aspect-square overflow-hidden bg-[#F6F6F3] mb-2">
                    <img
                      src={thumbUrl}
                      alt={tile.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    {isSelected && (
                      <div className="absolute top-1.5 right-1.5 w-5 h-5 bg-black text-white flex items-center justify-center">
                        <Check className="w-3 h-3" />
                      </div>
                    )}
                    <span className="absolute bottom-1.5 left-1.5 text-[9px] font-mono-tech bg-black/85 text-white px-1.5 py-0.5">
                      {tile.widthMm}×{tile.heightMm}
                    </span>
                  </div>

                  <div className="text-xs font-semibold text-black leading-snug line-clamp-1">
                    {tile.name}
                  </div>
                  <div className="text-[10px] text-[#76767A] truncate mt-0.5">
                    {tile.materialType}
                  </div>
                  <div className="flex items-center justify-between mt-1.5 text-[10px]">
                    <span className="px-1.5 py-0.5 bg-[#F6F6F3] text-[#464649] border border-[#E5E5E2]">
                      {tile.finish}
                    </span>
                    <span className="font-mono-tech font-medium text-black">
                      ₹{pricePerSqM}/m²
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Product Detail Footer */}
          {currentTile && (
            <div className="p-3 border-t border-[#E5E5E2] bg-[#F6F6F3] space-y-2.5">
              <div className="flex items-center gap-2.5">
                <img
                  src={getTileThumbnailDataUrl(currentTile)}
                  alt={currentTile.name}
                  className="w-11 h-11 object-cover border border-[#E5E5E2]"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold text-black truncate">
                    {currentTile.name}
                  </div>
                  <div className="text-[11px] text-[#78827D]">
                    {currentTile.widthMm}×{currentTile.heightMm} mm · {currentTile.finish}
                  </div>
                  <div className="text-[11px] font-mono-tech text-[#2C9B70] font-medium">
                    ₹{Math.round(currentTile.pricePerSqFt * 10.7639)}/m² (₹{currentTile.pricePerSqFt}/ft²)
                  </div>
                </div>
              </div>
              {!isWallSurface && (
                <button
                  onClick={() => applyTileToAllFloors(currentTile.id)}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg border border-[#E3E5E0] bg-white hover:border-[#202B30] text-xs font-medium text-[#202A2A] transition-colors cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 text-[#3978D5]" />
                  <span>Apply to All Room Floors</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {!currentAssignment ? (
            <div className="text-xs text-[#78827D] bg-[#F4F3EE] p-4 rounded-xl border border-[#E3E5E0]">
              Select a tile from the Material Library first to customize layout, rotation, grout, and finish on{' '}
              <strong>{surfaceLabel}</strong>.
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-[#202A2A] mb-2">Laying Pattern</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'straight', label: 'Straight' },
                      { id: 'diagonal', label: 'Diagonal' },
                      { id: 'brick', label: 'Brick (50%)' },
                      { id: 'running_bond', label: 'Running Bond' },
                      { id: 'herringbone', label: 'Herringbone' },
                      { id: 'basketweave', label: 'Basketweave' },
                      { id: 'custom_offset', label: 'Custom Offset' },
                    ] as { id: TileLayoutMode; label: string }[]
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      onClick={() => updateSelectedSurfaceSettings({ layout: mode.id })}
                      className={`py-1.5 px-2 rounded-lg text-[11px] border cursor-pointer ${
                        currentAssignment.layout === mode.id
                          ? 'bg-[#202B30] text-white border-[#202B30]'
                          : 'bg-[#F4F3EE] text-[#202A2A] border-[#E3E5E0]'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
                {currentAssignment.layout === 'custom_offset' && (
                  <div className="mt-2">
                    <div className="flex justify-between text-[11px] text-[#78827D] mb-1">
                      <span>Row Offset</span>
                      <span className="font-mono-tech">
                        {Math.round((currentAssignment.patternOffsetRatio ?? 0.5) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.9}
                      step={0.05}
                      value={currentAssignment.patternOffsetRatio ?? 0.5}
                      onChange={(e) =>
                        updateSelectedSurfaceSettings({ patternOffsetRatio: Number(e.target.value) })
                      }
                      className="w-full"
                    />
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-medium flex items-center gap-1.5 text-[#202A2A]">
                    <RotateCw className="w-3.5 h-3.5 text-[#3978D5]" />
                    Tile Orientation
                  </label>
                  <span className="text-xs font-mono-tech text-[#78827D]">
                    {currentAssignment.rotationDeg}°
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 mb-2">
                  {[0, 45, 90, 135].map((deg) => (
                    <button
                      key={deg}
                      onClick={() => updateSelectedSurfaceSettings({ rotationDeg: deg })}
                      className={`py-1.5 rounded-lg text-xs font-mono-tech border cursor-pointer ${
                        currentAssignment.rotationDeg === deg
                          ? 'bg-[#3978D5] text-white border-[#3978D5]'
                          : 'bg-[#F4F3EE] text-[#78827D] border-[#E3E5E0]'
                      }`}
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  min={0}
                  max={180}
                  step={5}
                  value={currentAssignment.rotationDeg}
                  onChange={(e) =>
                    updateSelectedSurfaceSettings({ rotationDeg: Number(e.target.value) })
                  }
                  className="w-full accent-[#202B30]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#202A2A]">Grout Joint Width</label>
                  <span className="text-xs font-mono-tech text-[#78827D]">
                    {currentAssignment.groutWidthMm} mm
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={0.5}
                  value={currentAssignment.groutWidthMm}
                  onChange={(e) =>
                    updateSelectedSurfaceSettings({ groutWidthMm: Number(e.target.value) })
                  }
                  className="w-full accent-[#202B30]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#202A2A] mb-2">Grout Colour</label>
                <div className="flex items-center gap-2">
                  {GROUT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      onClick={() => updateSelectedSurfaceSettings({ groutColor: hex })}
                      className={`w-7 h-7 rounded-full border-2 cursor-pointer ${
                        currentAssignment.groutColor.toLowerCase() === hex.toLowerCase()
                          ? 'border-[#3978D5] scale-110'
                          : 'border-[#E3E5E0]'
                      }`}
                      style={{ backgroundColor: hex }}
                      title={hex}
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-medium flex items-center gap-1.5 mb-2 text-[#202A2A]">
                  <Sparkles className="w-3.5 h-3.5 text-[#3978D5]" />
                  Surface Finish
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['default', 'Matte', 'Glossy'] as const).map((fin) => (
                    <button
                      key={fin}
                      onClick={() => updateSelectedSurfaceSettings({ finishOverride: fin })}
                      className={`py-1.5 rounded-lg text-xs capitalize border cursor-pointer ${
                        currentAssignment.finishOverride === fin
                          ? 'bg-[#202B30] text-white border-[#202B30]'
                          : 'bg-[#F4F3EE] text-[#78827D] border-[#E3E5E0]'
                      }`}
                    >
                      {fin === 'default' ? `Default` : fin}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </aside>
  );
};
