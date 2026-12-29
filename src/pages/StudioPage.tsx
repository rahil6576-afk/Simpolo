import React, { useRef, useState } from 'react';
import * as THREE from 'three';
import { Calculator, Camera, Check, Columns2, Download, ExternalLink, Eye, EyeOff, Home, Layers, Pencil, RotateCcw, Save, X, ZoomIn, ZoomOut } from 'lucide-react';
import { StudioHeader } from '../components/StudioHeader';
import { PipelineDebugModal } from '../features/debug/PipelineDebugModal';
import { getTileById } from '../data/tileCatalog';
import { exportHouseToGLB } from '../engine/geometry/glbExporter';
import { exportHouseToUSDZ } from '../engine/geometry/usdzExporter';
import { LiveArFloorModal } from '../features/three-d-viewer/LiveArFloorModal';
import { CalculatorModal } from '../features/price-calculator/CalculatorModal';
import { StudioViewport } from '../features/three-d-viewer/StudioViewport';
import { TileSidebar } from '../features/tile-editor/TileSidebar';
import { STUDIO_TAB_SNAPSHOT_KEY, useAppStore } from '../store/useAppStore';
import { computeInteriorLabelPoint, computePolygonBounds } from '../utils/geometry2d';
import { getDisplayRoomName } from '../utils/roomNaming';
import { formatArea } from '../utils/units';

export const StudioPage: React.FC = () => {
  const floorPlan = useAppStore((s) => s.floorPlan);
  const cvDiagnostics = useAppStore((s) => s.cvDiagnostics);
  const uploadedFile = useAppStore((s) => s.uploadedFile);
  const displayUnit = useAppStore((s) => s.displayUnit);
  const selectedRoomId = useAppStore((s) => s.selectedRoomId);
  const selectedSurfaceId = useAppStore((s) => s.selectedSurfaceId);
  const surfaceAssignments = useAppStore((s) => s.surfaceAssignments);
  const hiddenWallIds = useAppStore((s) => s.hiddenWallIds);

  const selectRoom = useAppStore((s) => s.selectRoom);
  const selectSurface = useAppStore((s) => s.selectSurface);
  const toggleHideWall = useAppStore((s) => s.toggleHideWall);
  const updateRoom = useAppStore((s) => s.updateRoom);
  const saveCurrentDesign = useAppStore((s) => s.saveCurrentDesign);
  const isDemoMode = useAppStore((s) => s.isDemoMode);

  const houseGroupRef = useRef<THREE.Group | null>(null);
  const [calcOpen, setCalcOpen] = useState(false);
  const [liveArOpen, setLiveArOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [pipelineDebugOpen, setPipelineDebugOpen] = useState(false);
  const [saveProjectName, setSaveProjectName] = useState('');
  const [saveImageName, setSaveImageName] = useState('');
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [editingRoomName, setEditingRoomName] = useState('');
  const [saveToast, setSaveToast] = useState(false);
  const [splitCompare2D, setSplitCompare2D] = useState(false);
  const [bpZoom, setBpZoom] = useState(1);
  const [bpPan, setBpPan] = useState({ x: 0, y: 0 });
  const bpDragRef = useRef<{ dragging: boolean; x: number; y: number }>({ dragging: false, x: 0, y: 0 });

  const selectedRoom = floorPlan.rooms.find((r) => r.id === selectedRoomId) ?? floorPlan.rooms[0];
  const currentAssignment = surfaceAssignments[selectedSurfaceId];
  const currentTile = currentAssignment ? getTileById(currentAssignment.tileId) : null;

  const handleOpenSaveModal = () => {
    setSaveProjectName(floorPlan.name);
    setSaveImageName(uploadedFile?.name ?? `${floorPlan.name}.png`);
    setSaveModalOpen(true);
  };

  const handleConfirmSave = () => {
    saveCurrentDesign(saveProjectName, saveImageName);
    setSaveModalOpen(false);
    setSaveToast(true);
    setTimeout(() => setSaveToast(false), 2000);
  };

  const handleExportGLB = async () => {
    if (!houseGroupRef.current) return;
    setExporting(true);
    try {
      await exportHouseToGLB(houseGroupRef.current, `${floorPlan.id}.glb`);
    } finally {
      setExporting(false);
    }
  };

  const handleExportUSDZ = async () => {
    if (!houseGroupRef.current) return;
    setExporting(true);
    try {
      await exportHouseToUSDZ(houseGroupRef.current, `${floorPlan.id}-ar.usdz`);
    } finally {
      setExporting(false);
    }
  };

  const handleOpenStudioNewTab = () => {
    try {
      localStorage.setItem(
        STUDIO_TAB_SNAPSHOT_KEY,
        JSON.stringify({
          floorPlan,
          surfaceAssignments,
          selectedRoomId: selectedRoom?.id ?? floorPlan.rooms[0]?.id ?? '',
          selectedSurfaceId,
          isDemoMode,
        })
      );
    } catch {
      // ignore storage quota errors
    }
    const url = `${window.location.origin}${window.location.pathname}?studioTab=1`;
    window.open(url, '_blank', 'noopener');
  };

  const handleDownload3DImage = () => {
    const canvasEl = document.querySelector('canvas');
    if (!canvasEl) return;
    const dataUrl = canvasEl.toDataURL('image/png', 0.95);
    const link = document.createElement('a');
    const safeName = (floorPlan.name || '3d-plan').replace(/[^\w\-]+/g, '_');
    link.href = dataUrl;
    link.download = `${safeName}-3d.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const roomWalls =
    selectedRoom && selectedRoom.wallIds.length > 0
      ? floorPlan.walls.filter((w) => selectedRoom.wallIds.includes(w.id))
      : floorPlan.walls.slice(0, 8);

  return (
    <div className="min-h-screen lg:h-screen w-full flex flex-col bg-[#F6F6F3] text-[#141414] lg:overflow-hidden">
      <StudioHeader
        stage="studio"
        saveStatus={saveToast ? 'Saved' : 'Synced'}
        showUndoRedo
        extraActions={
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleOpenSaveModal}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[2px] border border-[#E5E5E2] bg-white text-[11px] uppercase tracking-[0.04em] font-medium hover:border-black cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 text-[#1F7A54]" />
              <span className="hidden md:inline">{saveToast ? 'Saved!' : 'Save'}</span>
            </button>

            <button
              onClick={handleOpenStudioNewTab}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[2px] border border-[#D4D4D0] bg-white text-black text-[11px] uppercase tracking-[0.04em] font-medium hover:border-black cursor-pointer whitespace-nowrap"
              title="Open this complete 3D Studio setup in a new browser tab"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">New Tab</span>
            </button>

            <button
              onClick={() => setSplitCompare2D(!splitCompare2D)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[2px] border text-[11px] uppercase tracking-[0.04em] font-medium cursor-pointer ${
                splitCompare2D
                  ? 'bg-black text-white border-black'
                  : 'border-[#E5E5E2] bg-white hover:border-black'
              }`}
              title="Synchronized 2D Blueprint & 3D House Comparison"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">2D | 3D</span>
            </button>

            <button
              onClick={() => setPipelineDebugOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[2px] border border-[#E5E5E2] bg-white text-[11px] uppercase tracking-[0.04em] font-medium hover:border-black cursor-pointer"
              title="4-Stage Pipeline Debugger"
            >
              <Layers className="w-3.5 h-3.5 text-black" />
              <span className="hidden lg:inline">Debug</span>
            </button>

            <button
              onClick={() => setCalcOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#E3E5E0] text-xs font-medium hover:bg-[#F4F3EE] cursor-pointer"
            >
              <Calculator className="w-3.5 h-3.5 text-[#2C9B70]" />
              <span className="hidden sm:inline">Estimate</span>
            </button>
          </div>
        }
        primaryAction={
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleDownload3DImage}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#E3E5E0] bg-white text-[#202A2A] text-xs font-medium hover:bg-[#F4F3EE] cursor-pointer"
              title="Download 3D Plan as PNG Image"
            >
              <Camera className="w-3.5 h-3.5 text-[#2C9B70]" />
              <span className="hidden sm:inline">Save Image</span>
            </button>
            <button
              onClick={() => setLiveArOpen(true)}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md border border-black bg-black text-white text-xs font-medium hover:bg-[#262629] cursor-pointer whitespace-nowrap"
              title="Open Live AR Floor Preview (WebXR / Camera)"
            >
              <Camera className="w-3.5 h-3.5 shrink-0" />
              <span>Live AR</span>
            </button>
            <button
              onClick={handleExportUSDZ}
              disabled={exporting}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md border border-[#E5E5E2] bg-white text-[#141414] text-xs font-medium hover:border-black cursor-pointer whitespace-nowrap"
              title="Export Apple USDZ for iOS AR Quick Look"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>AR</span>
              <span className="hidden sm:inline">(.USDZ)</span>
            </button>
            <button
              onClick={handleExportGLB}
              disabled={exporting}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C3A40] cursor-pointer whitespace-nowrap"
              title="Export GLB for Android AR Scene Viewer & 3D viewers"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{exporting ? 'Exporting...' : 'GLB'}</span>
            </button>
          </div>
        }
      />

      {/* Main 3-Column Studio Body */}
      <div className="flex-1 flex flex-col lg:flex-row lg:overflow-hidden">
        {/* Mobile Room Selector Strip */}
        <div className="flex lg:hidden items-center gap-2 overflow-x-auto bg-white border-b border-[#E5E5E2] px-3 py-2 shrink-0">
          {floorPlan.rooms.map((room) => {
            const active = selectedRoom?.id === room.id;
            return (
              <button
                key={room.id}
                onClick={() => {
                  selectRoom(room.id);
                  selectSurface(`${room.id}::floor`);
                }}
                className={`px-3 py-1.5 text-[11px] font-medium whitespace-nowrap border cursor-pointer ${
                  active
                    ? 'bg-black text-white border-black'
                    : 'bg-[#F6F6F3] text-[#141414] border-[#E5E5E2]'
                }`}
              >
                {getDisplayRoomName(room, floorPlan.rooms)}
              </button>
            );
          })}
        </div>

        {/* Left Sidebar: Room & Surface Navigator */}
        <aside className="hidden lg:flex w-62 shrink-0 border-r border-[#E3E5E0] bg-white flex-col overflow-hidden">
          <div className="p-3.5 border-b border-[#E3E5E0]">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#78827D]">
              Spaces ({floorPlan.rooms.length})
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
            {floorPlan.rooms.map((room) => {
              const isRoomActive = selectedRoom?.id === room.id;
              const assign = surfaceAssignments[`${room.id}::floor`];
              const tile = assign ? getTileById(assign.tileId) : null;
              return (
                <div key={room.id} className="space-y-1">
                  {editingRoomId === room.id ? (
                    <div className="p-2 rounded-lg border border-[#3978D5] bg-white flex items-center gap-1.5">
                      <input
                        type="text"
                        autoFocus
                        value={editingRoomName}
                        onChange={(e) => setEditingRoomName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const next = editingRoomName.trim();
                            if (next) {
                              updateRoom(room.id, (r) => ({ ...r, name: next, source: 'edited' }));
                            }
                            setEditingRoomId(null);
                          } else if (e.key === 'Escape') {
                            setEditingRoomId(null);
                          }
                        }}
                        className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-[#E3E5E0] bg-[#F4F3EE] focus:bg-white focus:outline-none"
                      />
                      <button
                        onClick={() => {
                          const next = editingRoomName.trim();
                          if (next) {
                            updateRoom(room.id, (r) => ({ ...r, name: next, source: 'edited' }));
                          }
                          setEditingRoomId(null);
                        }}
                        className="p-1 rounded bg-[#2C9B70] text-white cursor-pointer"
                        title="Save room name"
                      >
                        <Check className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <div
                      onClick={() => selectRoom(room.id, true)}
                      className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer group ${
                        isRoomActive
                          ? 'border-[#3978D5] bg-[#3978D5]/6'
                          : 'border-transparent hover:bg-[#F4F3EE]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-medium text-[#202A2A] flex items-center gap-1.5 truncate">
                          <Home className="w-3 h-3 text-[#3978D5] shrink-0" />
                          <span className="truncate">{getDisplayRoomName(room, floorPlan.rooms)}</span>
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingRoomId(room.id);
                              setEditingRoomName(getDisplayRoomName(room, floorPlan.rooms));
                            }}
                            className="p-0.5 rounded text-[#78827D] opacity-0 group-hover:opacity-100 hover:text-[#202A2A] transition-opacity cursor-pointer"
                            title="Rename space"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <span className="text-[10px] font-mono-tech text-[#78827D]">
                            {formatArea(room.areaSqM, displayUnit)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-1 mt-1">
                        <span className="text-[10px] text-[#78827D] truncate">
                          {tile ? tile.name : 'Default Finish'}
                        </span>
                        {!room.verified && room.verificationStatus === 'review_required' && (
                          <span className="text-[9.5px] text-[#D69B45] font-medium shrink-0">Review</span>
                        )}
                        {!room.verified && room.verificationStatus === 'needs_correction' && (
                          <span className="text-[9.5px] text-[#D95C58] font-medium shrink-0">Needs fix</span>
                        )}
                      </div>
                    </div>
                  )}
                  {room.zones && room.zones.length > 1 && (
                    <div className="pl-5 space-y-0.5">
                      {room.zones.map((z) => (
                        <button
                          key={z.id}
                          onClick={() => selectRoom(room.id, true)}
                          className="w-full text-left px-2 py-1 rounded text-[10.5px] text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE] flex items-center justify-between cursor-pointer"
                        >
                          <span className="truncate">↳ {z.name}</span>
                          <span className="text-[9.5px] font-mono-tech">{Math.round(z.confidence * 100)}%</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {selectedRoom && (
              <div className="pt-4 mt-3 border-t border-[#E3E5E0] space-y-1.5">
                <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[#78827D] flex items-center gap-1.5">
                  <Layers className="w-3 h-3" />
                  Surfaces
                </div>

                <button
                  onClick={() => selectSurface(`${selectedRoom.id}::floor`)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs border cursor-pointer ${
                    selectedSurfaceId === `${selectedRoom.id}::floor`
                      ? 'bg-[#202B30] text-white border-[#202B30]'
                      : 'bg-[#F4F3EE] text-[#202A2A] border-[#E3E5E0]'
                  }`}
                >
                  Floor ({formatArea(selectedRoom.areaSqM, displayUnit)})
                </button>

                <div className="text-[10px] text-[#78827D] px-1 pt-1">
                  Walls (click in 3D or select)
                </div>

                {roomWalls.map((wall, idx) => {
                  const sid = `wall::${wall.id}`;
                  const isHidden = hiddenWallIds.includes(wall.id);
                  const hasTile = Boolean(surfaceAssignments[sid]);
                  return (
                    <div key={wall.id} className="flex items-center gap-1">
                      <button
                        onClick={() => selectSurface(sid)}
                        className={`flex-1 text-left px-2.5 py-1.5 rounded-lg text-[11px] border truncate cursor-pointer ${
                          selectedSurfaceId === sid
                            ? 'bg-[#202B30] text-white border-[#202B30]'
                            : 'bg-white text-[#202A2A] border-[#E3E5E0] hover:bg-[#F4F3EE]'
                        }`}
                      >
                        Wall {idx + 1} {hasTile ? '• Tiled' : ''}
                      </button>
                      <button
                        onClick={() => toggleHideWall(wall.id)}
                        className="p-1.5 rounded-lg border border-[#E3E5E0] text-[#78827D] hover:text-[#202A2A] cursor-pointer"
                        title={isHidden ? 'Show wall' : 'Hide wall'}
                      >
                        {isHidden ? (
                          <EyeOff className="w-3 h-3 text-[#D69B45]" />
                        ) : (
                          <Eye className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Center: 3D Viewport (+ Synchronized 2D Split View) */}
        <main className="flex-1 min-h-[320px] relative flex">
          {splitCompare2D && (
            <div className="w-1/2 h-full border-r border-[#E3E5E0] bg-[#F4F3EE] p-3 flex flex-col overflow-hidden">
              <div className="text-[11px] font-medium text-[#202A2A] mb-2 flex items-center justify-between">
                <span>2D Blueprint & Reconstructed Polygons</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setBpZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                    className="p-1 rounded border border-[#E3E5E0] bg-white hover:bg-[#FAF8F4] cursor-pointer"
                    title="Zoom Out 2D Blueprint"
                  >
                    <ZoomOut className="w-3 h-3" />
                  </button>
                  <span className="text-[10px] font-mono-tech text-[#78827D] w-10 text-center">
                    {Math.round(bpZoom * 100)}%
                  </span>
                  <button
                    onClick={() => setBpZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
                    className="p-1 rounded border border-[#E3E5E0] bg-white hover:bg-[#FAF8F4] cursor-pointer"
                    title="Zoom In 2D Blueprint"
                  >
                    <ZoomIn className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => {
                      setBpZoom(1);
                      setBpPan({ x: 0, y: 0 });
                    }}
                    className="p-1 rounded border border-[#E3E5E0] bg-white hover:bg-[#FAF8F4] cursor-pointer"
                    title="Reset 2D View"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div
                onWheel={(e) => {
                  e.preventDefault();
                  const delta = e.deltaY < 0 ? 0.15 : -0.15;
                  setBpZoom((z) => Math.max(0.5, Math.min(5, Number((z + delta).toFixed(2)))));
                }}
                onPointerDown={(e) => {
                  bpDragRef.current = { dragging: true, x: e.clientX - bpPan.x, y: e.clientY - bpPan.y };
                }}
                onPointerMove={(e) => {
                  if (!bpDragRef.current.dragging) return;
                  setBpPan({ x: e.clientX - bpDragRef.current.x, y: e.clientY - bpDragRef.current.y });
                }}
                onPointerUp={() => {
                  bpDragRef.current.dragging = false;
                }}
                onPointerLeave={() => {
                  bpDragRef.current.dragging = false;
                }}
                className="flex-1 bg-white rounded-xl border border-[#E3E5E0] p-2 flex items-center justify-center overflow-hidden cursor-grab active:cursor-grabbing select-none"
              >
                {(() => {
                  const ppm = 40;
                  let wM = 14;
                  let hM = 11;
                  if (floorPlan.sourceImageWidth && floorPlan.sourceImageHeight && floorPlan.pixelsPerMeter) {
                    wM = floorPlan.sourceImageWidth / floorPlan.pixelsPerMeter;
                    hM = floorPlan.sourceImageHeight / floorPlan.pixelsPerMeter;
                  } else {
                    const pts = [
                      ...floorPlan.rooms.flatMap((r) => r.polygon),
                      ...floorPlan.walls.flatMap((w) => [w.start, w.end]),
                    ];
                    const b = computePolygonBounds(pts);
                    wM = Math.max(12, Math.ceil(b.maxX + 2));
                    hM = Math.max(10, Math.ceil(b.maxY + 2));
                  }
                  return (
                    <svg
                      viewBox={`0 0 ${wM * ppm} ${hM * ppm}`}
                      className="w-full h-full max-h-full transition-transform duration-75"
                      style={{
                        transform: `translate(${bpPan.x}px, ${bpPan.y}px) scale(${bpZoom})`,
                        transformOrigin: 'center center',
                      }}
                    >
                      {uploadedFile && (
                        <image
                          href={uploadedFile.dataUrl}
                          x={0}
                          y={0}
                          width={wM * ppm}
                          height={hM * ppm}
                          opacity={0.45}
                          preserveAspectRatio="none"
                        />
                      )}
                      {floorPlan.rooms.map((r) => {
                        const isSel = r.id === selectedRoom?.id;
                        const [cx, cz] = r.labelPosition ?? computeInteriorLabelPoint(r.polygon);
                        const displayName = getDisplayRoomName(r, floorPlan.rooms);
                        const rb = computePolygonBounds(r.polygon);
                        const roomWPx = rb.width * ppm;
                        const fontSize = Math.max(
                          6,
                          Math.min(10.5, (roomWPx * 0.72) / Math.max(4, displayName.length * 0.56))
                        );
                        return (
                          <g
                            key={r.id}
                            onClick={() => selectRoom(r.id, true)}
                            className="cursor-pointer"
                          >
                            <polygon
                              points={r.polygon.map(([x, z]) => `${x * ppm},${z * ppm}`).join(' ')}
                              fill={isSel ? 'rgba(57,120,213,0.22)' : 'rgba(57,120,213,0.08)'}
                              stroke={isSel ? '#3978D5' : '#2C9B70'}
                              strokeWidth={isSel ? 2.4 : 1.2}
                            />
                            <text
                              x={cx * ppm}
                              y={cz * ppm + 3}
                              textAnchor="middle"
                              fontSize={fontSize}
                              className="font-medium fill-[#202A2A] pointer-events-none"
                            >
                              {displayName}
                            </text>
                          </g>
                        );
                      })}
                      {floorPlan.walls.map((w) => (
                        <line
                          key={w.id}
                          x1={w.start[0] * ppm}
                          y1={w.start[1] * ppm}
                          x2={w.end[0] * ppm}
                          y2={w.end[1] * ppm}
                          stroke="#2C9B70"
                          strokeWidth={Math.max(2.5, w.thickness * ppm * 0.7)}
                        />
                      ))}
                    </svg>
                  );
                })()}
              </div>
            </div>
          )}

          <div className={splitCompare2D ? 'w-1/2 h-full relative' : 'w-full h-full relative'}>
            <StudioViewport houseGroupRef={houseGroupRef} />
          </div>

          {/* Mobile Room Switcher */}
          <div className="lg:hidden absolute bottom-3 left-3 z-10 flex gap-1.5 overflow-x-auto max-w-[calc(100%-24px)] bg-white/95 backdrop-blur-md p-1.5 rounded-xl border border-[#E3E5E0]">
            {floorPlan.rooms.map((r) => (
              <button
                key={r.id}
                onClick={() => selectRoom(r.id, true)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                  selectedRoom?.id === r.id ? 'bg-[#202B30] text-white' : 'text-[#78827D]'
                }`}
              >
                {getDisplayRoomName(r, floorPlan.rooms)}
              </button>
            ))}
          </div>
        </main>

        {/* Right Sidebar: Material Library */}
        <div className="h-[42vh] lg:h-full shrink-0">
          <TileSidebar />
        </div>
      </div>

      {/* Bottom Telemetry Bar */}
      <footer className="h-8 shrink-0 border-t border-[#E3E5E0] bg-white px-4 flex items-center justify-between text-[11px] text-[#78827D]">
        <div className="flex items-center gap-4 truncate">
          <span>
            Space: <strong className="text-[#202A2A] font-medium">{selectedRoom?.name ?? '—'}</strong>
          </span>
          <span>
            Surface:{' '}
            <strong className="text-[#202A2A] font-medium">
              {selectedSurfaceId.startsWith('wall::') ? 'Wall' : 'Floor'}
            </strong>
          </span>
          {selectedRoom && (
            <span className="hidden sm:inline font-mono-tech">
              Area: {formatArea(selectedRoom.areaSqM, displayUnit)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 truncate">
          {currentTile ? (
            <span className="font-mono-tech text-[#202A2A]">
              {currentTile.name} ({currentTile.widthMm}×{currentTile.heightMm}mm)
            </span>
          ) : (
            <span>Painted Plaster (Click to tile)</span>
          )}
        </div>
      </footer>

      <CalculatorModal open={calcOpen} onClose={() => setCalcOpen(false)} />
      {liveArOpen && (
        <LiveArFloorModal
          initialTileId={currentTile?.id}
          onClose={() => setLiveArOpen(false)}
        />
      )}
      {saveModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#E3E5E0] rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#202A2A]">Save 3D Planner Project</h3>
              <button
                onClick={() => setSaveModalOpen(false)}
                className="p-1 rounded text-[#78827D] hover:text-[#202A2A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] text-[#78827D] mb-1">
                  3D Planner / Project Name
                </label>
                <input
                  type="text"
                  value={saveProjectName}
                  onChange={(e) => setSaveProjectName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E3E5E0] bg-[#F4F3EE] focus:bg-white focus:border-[#3978D5] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#78827D] mb-1">
                  Floor Plan Image Name
                </label>
                <input
                  type="text"
                  value={saveImageName}
                  onChange={(e) => setSaveImageName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E3E5E0] bg-[#F4F3EE] focus:bg-white focus:border-[#3978D5] focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setSaveModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-[#E3E5E0] text-xs text-[#78827D] hover:text-[#202A2A] cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmSave}
                className="px-4 py-1.5 rounded-lg bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C9B70] cursor-pointer"
              >
                Save Project
              </button>
            </div>
          </div>
        </div>
      )}

      <PipelineDebugModal
        open={pipelineDebugOpen}
        onClose={() => setPipelineDebugOpen(false)}
        floorPlan={floorPlan}
        surfaceAssignments={surfaceAssignments}
        cvDiagnostics={cvDiagnostics}
      />
    </div>
  );
};
