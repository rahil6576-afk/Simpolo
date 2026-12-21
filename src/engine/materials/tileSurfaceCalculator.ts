import { isOutdoorSiteCategory, type FloorPlanModel, type OpeningData, type RoomData, type SurfaceAssignment, type TileProduct, type WallData } from '../../types/index.ts';
import { computePolygonArea, sqMetersToSqFeet } from '../../utils/geometry2d.ts';

export interface WallSurfaceAreaBreakdown {
  lengthM: number;
  grossAreaSqM: number;
  openingDeductionSqM: number;
  usableAreaSqM: number;
}

export interface TileQuantityEstimate {
  usableAreaSqM: number;
  usableAreaSqFt: number;
  requiredSqFt: number;
  tileCount: number;
  boxesNeeded: number;
  orderQtySqFt: number;
  orderQtySqM: number;
  pricePerSqM: number;
  materialCost: number;
  installCost: number;
}

export interface RoomFloorEstimateRow extends TileQuantityEstimate {
  room: RoomData;
  tile: TileProduct;
  areaSqFt: number;
}

export interface WallEstimateRow extends TileQuantityEstimate {
  id: string;
  label: string;
  wall: WallData;
  tile: TileProduct;
  areaSqM: number;
  areaSqFt: number;
  grossAreaSqM: number;
  openingDeductionSqM: number;
}

/**
 * Computes exact 2D centerline length in meters (straight or 16-segment quadratic Bezier).
 */
export function computeWallSurfaceLengthM(wall: WallData): number {
  if (wall.curved && wall.curveControl) {
    const segments = 16;
    let total = 0;
    let prevX = wall.start[0];
    let prevZ = wall.start[1];
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const mt = 1 - t;
      const x = mt * mt * wall.start[0] + 2 * mt * t * wall.curveControl[0] + t * t * wall.end[0];
      const z = mt * mt * wall.start[1] + 2 * mt * t * wall.curveControl[1] + t * t * wall.end[1];
      total += Math.hypot(x - prevX, z - prevZ);
      prevX = x;
      prevZ = z;
    }
    return total;
  }
  return Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]);
}

/**
 * Computes gross wall area, door/window opening deductions, and usable tileable wall area.
 */
export function computeWallUsableArea(
  wall: WallData,
  openings: OpeningData[]
): WallSurfaceAreaBreakdown {
  const lengthM = computeWallSurfaceLengthM(wall);
  const grossAreaSqM = lengthM * wall.height;
  const openingDeductionSqM = openings
    .filter((o) => o.wallId === wall.id)
    .reduce((sum, o) => sum + Math.max(0, o.width) * Math.max(0, o.height), 0);
  const usableAreaSqM = Math.max(0, grossAreaSqM - openingDeductionSqM);
  return {
    lengthM: Number(lengthM.toFixed(3)),
    grossAreaSqM: Number(grossAreaSqM.toFixed(3)),
    openingDeductionSqM: Number(openingDeductionSqM.toFixed(3)),
    usableAreaSqM: Number(usableAreaSqM.toFixed(3)),
  };
}

/**
 * Computes exact polygon floor area in m² (falling back to stored area only if < 3 vertices).
 */
export function computeRoomFloorTileArea(room: RoomData): number {
  if (room.polygon.length >= 3) {
    return Number(computePolygonArea(room.polygon).toFixed(3));
  }
  return Math.max(0, room.areaSqM);
}

/**
 * Computes tile count, boxes needed, order quantity, and cost with grout spacing & wastage.
 */
export function computeTileQuantityEstimate(options: {
  usableAreaSqM: number;
  tile: TileProduct;
  groutWidthMm?: number;
  wastagePercent: number;
  installationCostPerSqFt: number;
}): TileQuantityEstimate {
  const {
    usableAreaSqM,
    tile,
    groutWidthMm = 2,
    wastagePercent,
    installationCostPerSqFt,
  } = options;

  const usableAreaSqFt = sqMetersToSqFeet(usableAreaSqM);
  const requiredAreaSqM = usableAreaSqM * (1 + wastagePercent / 100);
  const requiredSqFt = usableAreaSqFt * (1 + wastagePercent / 100);

  const tileW = Math.max(0.02, tile.widthMm / 1000);
  const tileH = Math.max(0.02, tile.heightMm / 1000);
  const groutM = Math.max(0, groutWidthMm / 1000);

  const effectiveCellAreaSqM = (tileW + groutM) * (tileH + groutM);
  const tileCount =
    usableAreaSqM > 0 ? Math.max(1, Math.ceil(requiredAreaSqM / effectiveCellAreaSqM)) : 0;

  const tileAreaSqFt = sqMetersToSqFeet(tileW * tileH);
  const boxCoverageSqFt = tileAreaSqFt * Math.max(1, tile.tilesPerBox);
  const boxesNeeded = tileCount > 0 ? Math.max(1, Math.ceil(tileCount / Math.max(1, tile.tilesPerBox))) : 0;
  const orderQtySqFt = boxesNeeded * boxCoverageSqFt;
  const orderQtySqM = orderQtySqFt / 10.7639104;
  const pricePerSqM = Math.round(tile.pricePerSqFt * 10.7639104);
  const materialCost = orderQtySqFt * tile.pricePerSqFt;
  const installCost = orderQtySqFt * installationCostPerSqFt;

  return {
    usableAreaSqM,
    usableAreaSqFt,
    requiredSqFt,
    tileCount,
    boxesNeeded,
    orderQtySqFt,
    orderQtySqM,
    pricePerSqM,
    materialCost,
    installCost,
  };
}

/**
 * Builds the full project tile estimate across all tileable room floors and assigned walls.
 */
export function buildProjectTileEstimate(options: {
  floorPlan: FloorPlanModel;
  surfaceAssignments: Record<string, SurfaceAssignment>;
  getTileById: (id: string) => TileProduct;
  wastagePercent: number;
  installationCostPerSqFt: number;
}): {
  roomRows: RoomFloorEstimateRow[];
  wallRows: WallEstimateRow[];
  totalAreaSqM: number;
  totalOrderSqFt: number;
  totalMaterialCost: number;
  totalInstallCost: number;
  grandTotal: number;
} {
  const { floorPlan, surfaceAssignments, getTileById, wastagePercent, installationCostPerSqFt } = options;

  const roomRows: RoomFloorEstimateRow[] = [];
  for (const room of floorPlan.rooms) {
    const assignment = surfaceAssignments[`${room.id}::floor`];
    const skipByDefault = isOutdoorSiteCategory(room.category) || room.category === 'lift';
    if (skipByDefault && !assignment) continue;

    const tile = getTileById(assignment?.tileId ?? 'carrara-bianco-600x600');
    const usableAreaSqM = computeRoomFloorTileArea(room);
    if (usableAreaSqM <= 0) continue;

    const est = computeTileQuantityEstimate({
      usableAreaSqM,
      tile,
      groutWidthMm: assignment?.groutWidthMm ?? 2,
      wastagePercent,
      installationCostPerSqFt,
    });
    roomRows.push({
      ...est,
      room,
      tile,
      areaSqFt: est.usableAreaSqFt,
    });
  }

  const wallRows: WallEstimateRow[] = [];
  for (const [sid, assign] of Object.entries(surfaceAssignments)) {
    if (!sid.startsWith('wall::')) continue;
    const wallId = sid.replace('wall::', '');
    const wall = floorPlan.walls.find((w) => w.id === wallId);
    if (!wall) continue;

    const breakdown = computeWallUsableArea(wall, floorPlan.openings);
    if (breakdown.usableAreaSqM <= 0) continue;

    const tile = getTileById(assign.tileId);
    const est = computeTileQuantityEstimate({
      usableAreaSqM: breakdown.usableAreaSqM,
      tile,
      groutWidthMm: assign.groutWidthMm ?? 2,
      wastagePercent,
      installationCostPerSqFt,
    });
    wallRows.push({
      ...est,
      id: sid,
      label: `Wall (${wallId})`,
      wall,
      tile,
      areaSqM: breakdown.usableAreaSqM,
      areaSqFt: est.usableAreaSqFt,
      grossAreaSqM: breakdown.grossAreaSqM,
      openingDeductionSqM: breakdown.openingDeductionSqM,
    });
  }

  const totalAreaSqM =
    roomRows.reduce((s, r) => s + r.usableAreaSqM, 0) +
    wallRows.reduce((s, w) => s + w.areaSqM, 0);
  const totalOrderSqFt =
    roomRows.reduce((s, r) => s + r.orderQtySqFt, 0) +
    wallRows.reduce((s, w) => s + w.orderQtySqFt, 0);
  const totalMaterialCost =
    roomRows.reduce((s, r) => s + r.materialCost, 0) +
    wallRows.reduce((s, w) => s + w.materialCost, 0);
  const totalInstallCost =
    roomRows.reduce((s, r) => s + r.installCost, 0) +
    wallRows.reduce((s, w) => s + w.installCost, 0);

  return {
    roomRows,
    wallRows,
    totalAreaSqM,
    totalOrderSqFt,
    totalMaterialCost,
    totalInstallCost,
    grandTotal: totalMaterialCost + totalInstallCost,
  };
}
