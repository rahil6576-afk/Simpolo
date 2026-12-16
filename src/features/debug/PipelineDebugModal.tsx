import React, { useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, X, Layers } from 'lucide-react';
import { buildRoomFloorGeometry } from '../../engine/geometry/houseGeometryBuilder';
import { validateRoomSynchronization } from '../../engine/geometry/roomSyncValidation';
import type { CVDiagnostics, FloorPlanModel, SurfaceAssignment } from '../../types';
import { isOutdoorSiteCategory } from '../../types';
import { computePolygonCentroid } from '../../utils/geometry2d';

interface PipelineDebugModalProps {
  open: boolean;
  onClose: () => void;
  floorPlan: FloorPlanModel;
  surfaceAssignments: Record<string, SurfaceAssignment>;
  cvDiagnostics: CVDiagnostics | null;
}

const PALETTE = [
  '#3B82F6',
  '#10B981',
  '#F59E0B',
  '#8B5CF6',
  '#EC4899',
  '#06B6D4',
  '#84CC16',
  '#F97316',
  '#6366F1',
  '#14B8A6',
];

export const PipelineDebugModal: React.FC<PipelineDebugModalProps> = ({
  open,
  onClose,
  floorPlan,
  surfaceAssignments,
  cvDiagnostics,
}) => {
  const [showOriginalOverlay, setShowOriginalOverlay] = useState(true);
  const [slabOnly, setSlabOnly] = useState(false);

  const bounds = useMemo(() => {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;

    for (const r of floorPlan.rooms) {
      for (const [x, z] of r.polygon) {
        if (x < minX) minX = x;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (z > maxZ) maxZ = z;
      }
    }
    for (const w of floorPlan.walls) {
      minX = Math.min(minX, w.start[0], w.end[0]);
      minZ = Math.min(minZ, w.start[1], w.end[1]);
      maxX = Math.max(maxX, w.start[0], w.end[0]);
      maxZ = Math.max(maxZ, w.start[1], w.end[1]);
    }
    if (!Number.isFinite(minX)) {
      return { minX: 0, minZ: 0, width: 15, height: 12 };
    }
    const pad = 0.8;
    return {
      minX: minX - pad,
      minZ: minZ - pad,
      width: Math.max(2, maxX - minX + pad * 2),
      height: Math.max(2, maxZ - minZ + pad * 2),
    };
  }, [floorPlan]);

  const syncReport = useMemo(
    () => validateRoomSynchronization(floorPlan, surfaceAssignments),
    [floorPlan, surfaceAssignments]
  );

  const geometryStats = useMemo(() => {
    let validFloorMeshes = 0;
    let totalTriangles = 0;
    let outdoorAutoTiled = 0;

    for (const room of floorPlan.rooms) {
      const geom = buildRoomFloorGeometry(room.polygon);
      const posCount = geom.attributes.position?.count ?? 0;
      const triCount = geom.index ? geom.index.count / 3 : posCount / 3;
      if (posCount >= 3 && triCount >= 1) {
        validFloorMeshes++;
        totalTriangles += Math.round(triCount);
      }
      geom.dispose();

      if (isOutdoorSiteCategory(room.category) && surfaceAssignments[`${room.id}::floor`]) {
        outdoorAutoTiled++;
      }
    }

    return {
      validFloorMeshes,
      totalTriangles,
      outdoorAutoTiled,
      disconnectedWalls: floorPlan.walls.filter((w) => w.disconnected).length,
    };
  }, [floorPlan, surfaceAssignments]);

  if (!open) return null;

  const viewBox = `${bounds.minX} ${bounds.minZ} ${bounds.width} ${bounds.height}`;
  const imageWorldWidth =
    floorPlan.originalImageWidth && floorPlan.pixelsPerMeter
      ? floorPlan.originalImageWidth / floorPlan.pixelsPerMeter
      : null;
  const imageWorldHeight =
    floorPlan.originalImageHeight && floorPlan.pixelsPerMeter
      ? floorPlan.originalImageHeight / floorPlan.pixelsPerMeter
      : null;
  const alignedImageUnderlay =
    showOriginalOverlay &&
    cvDiagnostics?.originalDataUrl &&
    imageWorldWidth !== null &&
    imageWorldHeight !== null ? (
      <image
        href={cvDiagnostics.originalDataUrl}
        x={0}
        y={0}
        width={imageWorldWidth}
        height={imageWorldHeight}
        opacity={0.35}
        preserveAspectRatio="none"
      />
    ) : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-[#E3E5E0] rounded-xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E3E5E0] flex items-center justify-between bg-[#F4F3EE]">
          <div className="flex items-center gap-2.5">
            <Layers className="w-4 h-4 text-[#202B30]" />
            <div>
              <h2 className="text-sm font-semibold text-[#202A2A]">
                4-Stage Reconstruction Pipeline Debugger
              </h2>
              <p className="text-[11px] text-[#78827D]">
                Canonical Model: {floorPlan.rooms.length} spaces · {floorPlan.walls.length} walls ·{' '}
                {floorPlan.openings.length} openings · Scale:{' '}
                {floorPlan.pixelsPerMeter ? `${floorPlan.pixelsPerMeter.toFixed(1)} px/m` : 'n/a'}
                {floorPlan.planCategories?.length
                  ? ` · Type: ${floorPlan.planCategories.join(', ')}`
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {cvDiagnostics?.originalDataUrl && imageWorldWidth !== null && (
              <button
                type="button"
                onClick={() => setShowOriginalOverlay((v) => !v)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                  showOriginalOverlay
                    ? 'bg-[#202B30] text-white border-[#202B30]'
                    : 'bg-white text-[#202A2A] border-[#E3E5E0] hover:bg-black/5'
                }`}
              >
                {showOriginalOverlay ? 'Original Overlay: ON' : 'Original Overlay: OFF'}
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-md hover:bg-black/5 text-[#78827D] hover:text-[#202A2A]"
              aria-label="Close Pipeline Debugger"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Validation Summary Strip */}
        <div className="px-5 py-2.5 border-b border-[#E3E5E0] bg-white flex flex-wrap items-center gap-4 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium">
            {syncReport.valid ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#2C9B70]" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-[#D95C58]" />
            )}
            Sync Validation: {syncReport.valid ? 'PASS' : `${syncReport.issues.length} issue(s)`}
          </span>
          <span className="text-[#78827D]">
            3D Floor Meshes:{' '}
            <strong className="text-[#202A2A]">
              {geometryStats.validFloorMeshes}/{floorPlan.rooms.length}
            </strong>{' '}
            ({geometryStats.totalTriangles} tris)
          </span>
          <span className="text-[#78827D]">
            Disconnected Walls:{' '}
            <strong
              className={
                geometryStats.disconnectedWalls > 0 ? 'text-[#D69B45]' : 'text-[#2C9B70]'
              }
            >
              {geometryStats.disconnectedWalls}
            </strong>
          </span>
          <span className="text-[#78827D]">
            Outdoor Auto-Tiled:{' '}
            <strong
              className={
                geometryStats.outdoorAutoTiled > 0 ? 'text-[#D95C58]' : 'text-[#2C9B70]'
              }
            >
              {geometryStats.outdoorAutoTiled}
            </strong>
          </span>
          {syncReport.issues.slice(0, 2).map((iss, idx) => (
            <span key={idx} className="text-[11px] text-[#D95C58] bg-[#D95C58]/10 px-2 py-0.5 rounded">
              {iss}
            </span>
          ))}
        </div>

        {/* 4-View Grid */}
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto bg-[#F9F8F5]">
          {/* View A: Original Plan */}
          <div className="bg-white border border-[#E3E5E0] rounded-lg overflow-hidden flex flex-col">
            <div className="px-3 py-2 border-b border-[#E3E5E0] flex items-center justify-between text-xs font-medium text-[#202A2A]">
              <span>A. Original Plan</span>
              <span className="text-[11px] text-[#78827D]">
                {floorPlan.originalImageWidth && floorPlan.originalImageHeight
                  ? `${floorPlan.originalImageWidth}×${floorPlan.originalImageHeight}px`
                  : 'Canonical Model'}
              </span>
            </div>
            <div className="h-64 bg-[#F4F3EE] flex items-center justify-center p-2 overflow-hidden">
              {cvDiagnostics?.originalDataUrl ? (
                <img
                  src={cvDiagnostics.originalDataUrl}
                  alt="Original uploaded blueprint"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="text-xs text-[#78827D] text-center px-4">
                  Original raster image is available after analyzing an uploaded blueprint.
                </div>
              )}
            </div>
          </div>

          {/* View B: Detected Walls & Openings */}
          <div className="bg-white border border-[#E3E5E0] rounded-lg overflow-hidden flex flex-col">
            <div className="px-3 py-2 border-b border-[#E3E5E0] flex items-center justify-between text-xs font-medium text-[#202A2A]">
              <span>B. Detected Walls & Openings</span>
              <span className="text-[11px] text-[#78827D]">
                {floorPlan.walls.length} walls · {floorPlan.openings.length} openings
              </span>
            </div>
            <div className="h-64 bg-[#F4F3EE] p-2">
              <svg viewBox={viewBox} className="w-full h-full">
                {alignedImageUnderlay}
                {floorPlan.walls.map((w) => (
                  <line
                    key={w.id}
                    x1={w.start[0]}
                    y1={w.start[1]}
                    x2={w.end[0]}
                    y2={w.end[1]}
                    stroke={
                      w.disconnected
                        ? '#D95C58'
                        : w.isRailing
                          ? '#D69B45'
                          : w.type === 'exterior'
                            ? '#202B30'
                            : '#2C9B70'
                    }
                    strokeWidth={Math.max(0.08, w.thickness)}
                    strokeLinecap="round"
                  />
                ))}
                {floorPlan.openings.map((op) => {
                  const wall = floorPlan.walls.find((w) => w.id === op.wallId);
                  if (!wall) return null;
                  const dx = wall.end[0] - wall.start[0];
                  const dz = wall.end[1] - wall.start[1];
                  const len = Math.max(0.05, Math.hypot(dx, dz));
                  const t = Math.max(0, Math.min(1, op.offsetMeters / len));
                  const cx = wall.start[0] + dx * t;
                  const cz = wall.start[1] + dz * t;
                  const color =
                    op.type === 'window' || op.type === 'sliding_window' ? '#3978D5' : '#D69B45';
                  return (
                    <circle
                      key={op.id}
                      cx={cx}
                      cy={cz}
                      r={0.18}
                      fill={color}
                      stroke="#FFFFFF"
                      strokeWidth={0.04}
                    />
                  );
                })}
                {(floorPlan.columns ?? []).map((col) => (
                  <rect
                    key={col.id}
                    x={col.center[0] - col.widthMeters / 2}
                    y={col.center[1] - col.depthMeters / 2}
                    width={col.widthMeters}
                    height={col.depthMeters}
                    fill="#111827"
                  />
                ))}
              </svg>
            </div>
          </div>

          {/* View C: Room Segmentation & Persistent IDs */}
          <div className="bg-white border border-[#E3E5E0] rounded-lg overflow-hidden flex flex-col">
            <div className="px-3 py-2 border-b border-[#E3E5E0] flex items-center justify-between text-xs font-medium text-[#202A2A]">
              <span>C. Room Segmentation & Persistent IDs</span>
              <span className="text-[11px] text-[#78827D]">
                {floorPlan.rooms.length} polygons
              </span>
            </div>
            <div className="h-64 bg-[#F4F3EE] p-2">
              <svg viewBox={viewBox} className="w-full h-full">
                {alignedImageUnderlay}
                {floorPlan.rooms.map((room, idx) => {
                  const color = PALETTE[idx % PALETTE.length];
                  const pts = room.polygon.map(([x, z]) => `${x},${z}`).join(' ');
                  const [cx, cz] = room.labelPosition ?? computePolygonCentroid(room.polygon);
                  return (
                    <g key={room.id}>
                      <polygon
                        points={pts}
                        fill={color}
                        fillOpacity={0.22}
                        stroke={color}
                        strokeWidth={0.07}
                      />
                      <text
                        x={cx}
                        y={cz - 0.12}
                        textAnchor="middle"
                        fontSize={0.32}
                        fontWeight="600"
                        fill="#111827"
                      >
                        {room.name}
                      </text>
                      <text
                        x={cx}
                        y={cz + 0.22}
                        textAnchor="middle"
                        fontSize={0.24}
                        fill="#4B5563"
                      >
                        {room.id} · {room.areaSqM.toFixed(1)}m²
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* View D: Generated 3D Geometry Projection */}
          <div className="bg-white border border-[#E3E5E0] rounded-lg overflow-hidden flex flex-col">
            <div className="px-3 py-2 border-b border-[#E3E5E0] flex items-center justify-between text-xs font-medium text-[#202A2A]">
              <span>D. Generated 3D Geometry (Top-Down)</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSlabOnly((v) => !v)}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                    slabOnly
                      ? 'bg-[#2C9B70] text-white border-[#2C9B70]'
                      : 'bg-white text-[#202A2A] border-[#E3E5E0] hover:bg-black/5'
                  }`}
                >
                  {slabOnly ? 'Slab Only: ON' : 'Slab Only'}
                </button>
                <span className="text-[11px] text-[#78827D]">
                  {geometryStats.validFloorMeshes} meshes · {geometryStats.totalTriangles} tris
                </span>
              </div>
            </div>
            <div className="h-64 bg-[#EAE8E1] p-2">
              <svg viewBox={viewBox} className="w-full h-full">
                {alignedImageUnderlay}
                {floorPlan.rooms.map((room) => {
                  const pts = room.polygon.map(([x, z]) => `${x},${z}`).join(' ');
                  const isOutdoor = isOutdoorSiteCategory(room.category);
                  const fill =
                    slabOnly && room.spaceType === 'open'
                      ? '#3B82F6'
                      : room.category === 'garden' || room.category === 'landscape'
                        ? '#7AA366'
                        : room.category === 'road' || room.category === 'parking_bay'
                          ? '#5C6168'
                          : isOutdoor
                            ? '#CFC8BC'
                            : '#DFD7C8';
                  return (
                    <polygon
                      key={`3d_${room.id}`}
                      points={pts}
                      fill={fill}
                      fillOpacity={slabOnly ? 0.65 : 1}
                      stroke={slabOnly && room.spaceType === 'open' ? '#1D4ED8' : '#9CA3AF'}
                      strokeWidth={slabOnly ? 0.05 : 0.03}
                    />
                  );
                })}
                {!slabOnly &&
                  floorPlan.walls.map((w) => (
                    <line
                      key={`3d_${w.id}`}
                      x1={w.start[0]}
                      y1={w.start[1]}
                      x2={w.end[0]}
                      y2={w.end[1]}
                      stroke="#FFFFFF"
                      strokeWidth={Math.max(0.1, w.thickness)}
                      strokeLinecap="square"
                    />
                  ))}
                {!slabOnly &&
                  (floorPlan.lifts ?? []).map((lift) => (
                    <rect
                      key={`3d_${lift.id}`}
                      x={lift.center[0] - lift.widthMeters * 0.35}
                      y={lift.center[1] - lift.lengthMeters * 0.35}
                      width={lift.widthMeters * 0.7}
                      height={lift.lengthMeters * 0.7}
                      fill="#6D747C"
                    />
                  ))}
              </svg>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
