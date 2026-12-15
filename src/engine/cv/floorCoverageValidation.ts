import type { FloorPlanModel } from '../../types';
import { computePolygonBounds } from '../../utils/geometry2d';
import { isValidRoomPolygon } from './polygonValidation';
import { pointInPolygon } from './roomReconstruction';

export interface FloorCoverageReport {
  totalSpaces: number;
  validFloorMeshes: number;
  enclosedAreaSqM: number;
  openSpaceAreaSqM: number;
  totalCoveredAreaSqM: number;
  wallFootprintAreaSqM: number;
  coverageRatio: number;
  overlappingPairs: [string, string][];
  warnings: string[];
  passed: boolean;
}

export function validateFloorCoverage(plan: FloorPlanModel): FloorCoverageReport {
  const warnings: string[] = [];
  let validFloorMeshes = 0;
  let enclosedAreaSqM = 0;
  let openSpaceAreaSqM = 0;

  for (const r of plan.rooms) {
    const check = isValidRoomPolygon(r.polygon);
    if (!check.valid) {
      warnings.push(`${r.name}: ${check.reason}`);
      continue;
    }
    validFloorMeshes++;
    if (r.spaceType === 'open') {
      openSpaceAreaSqM += r.areaSqM;
    } else {
      enclosedAreaSqM += r.areaSqM;
    }
  }

  const totalCoveredAreaSqM = Number((enclosedAreaSqM + openSpaceAreaSqM).toFixed(2));

  // Estimate building footprint from wall bounding box
  const wallPts = plan.walls.flatMap((w) => [w.start, w.end]);
  const wallBounds = computePolygonBounds(wallPts);
  const wallFootprintAreaSqM = Number((wallBounds.width * wallBounds.length).toFixed(2));

  // Check pairwise room polygon overlap via interior grid sampling
  const overlappingPairs: [string, string][] = [];
  for (let i = 0; i < plan.rooms.length; i++) {
    const a = plan.rooms[i];
    const ba = computePolygonBounds(a.polygon);
    for (let j = i + 1; j < plan.rooms.length; j++) {
      const b = plan.rooms[j];
      const bb = computePolygonBounds(b.polygon);
      if (ba.maxX <= bb.minX || bb.maxX <= ba.minX || ba.maxY <= bb.minY || bb.maxY <= ba.minY) {
        continue;
      }
      const ox0 = Math.max(ba.minX, bb.minX);
      const ox1 = Math.min(ba.maxX, bb.maxX);
      const oy0 = Math.max(ba.minY, bb.minY);
      const oy1 = Math.min(ba.maxY, bb.maxY);
      let overlapHits = 0;
      const step = 0.25;
      for (let y = oy0 + 0.12; y < oy1 - 0.12; y += step) {
        for (let x = ox0 + 0.12; x < ox1 - 0.12; x += step) {
          if (pointInPolygon(x, y, a.polygon) && pointInPolygon(x, y, b.polygon)) {
            overlapHits++;
          }
        }
      }
      if (overlapHits * step * step > 0.4) {
        overlappingPairs.push([a.name, b.name]);
        warnings.push(`Overlapping floor polygons: ${a.name} & ${b.name}`);
      }
    }
  }

  const coverageRatio =
    wallFootprintAreaSqM > 1
      ? Math.min(1, Number((totalCoveredAreaSqM / wallFootprintAreaSqM).toFixed(2)))
      : 1;

  if (wallFootprintAreaSqM > 15 && coverageRatio < 0.42) {
    warnings.push(
      `Low floor coverage (${Math.round(coverageRatio * 100)}% of wall footprint) — check for unclosed rooms.`
    );
  }

  return {
    totalSpaces: plan.rooms.length,
    validFloorMeshes,
    enclosedAreaSqM: Number(enclosedAreaSqM.toFixed(2)),
    openSpaceAreaSqM: Number(openSpaceAreaSqM.toFixed(2)),
    totalCoveredAreaSqM,
    wallFootprintAreaSqM,
    coverageRatio,
    overlappingPairs,
    warnings,
    passed: warnings.length === 0 && validFloorMeshes > 0,
  };
}
