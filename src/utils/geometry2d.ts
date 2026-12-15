import type { Point2D, RoomData, WallData } from '../types';

/** Shoelace formula for polygon area in m² */
export function computePolygonArea(polygon: Point2D[]): number {
  if (polygon.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [x1, y1] = polygon[i];
    const [x2, y2] = polygon[(i + 1) % polygon.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

export function computePolygonBounds(polygon: Point2D[]) {
  if (polygon.length === 0) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, length: 0 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of polygon) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: Math.max(0, maxX - minX),
    length: Math.max(0, maxY - minY),
  };
}

export function computePolygonCentroid(polygon: Point2D[]): Point2D {
  if (polygon.length === 0) return [0, 0];
  let signedArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [x0, y0] = polygon[i];
    const [x1, y1] = polygon[(i + 1) % polygon.length];
    const a = x0 * y1 - x1 * y0;
    signedArea += a;
    cx += (x0 + x1) * a;
    cy += (y0 + y1) * a;
  }
  if (Math.abs(signedArea) < 1e-6) {
    const bounds = computePolygonBounds(polygon);
    return [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2];
  }
  signedArea *= 0.5;
  return [cx / (6 * signedArea), cy / (6 * signedArea)];
}

export function isPointInPolygon2D(px: number, py: number, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointToSegmentDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq < 1e-12 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function minDistToPolygonEdges(px: number, py: number, poly: Point2D[]): number {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    const d = pointToSegmentDist(px, py, x1, y1, x2, y2);
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Computes a guaranteed interior label anchor point (pole-of-inaccessibility approximation)
 * so labels stay centered inside concave, L-shaped, or irregular rooms without touching walls.
 */
export function computeInteriorLabelPoint(polygon: Point2D[]): Point2D {
  if (polygon.length < 3) return [0, 0];
  const bounds = computePolygonBounds(polygon);
  const centroid = computePolygonCentroid(polygon);
  const minDim = Math.max(0.1, Math.min(bounds.width, bounds.length));

  if (
    isPointInPolygon2D(centroid[0], centroid[1], polygon) &&
    minDistToPolygonEdges(centroid[0], centroid[1], polygon) >= minDim * 0.22
  ) {
    return [Number(centroid[0].toFixed(2)), Number(centroid[1].toFixed(2))];
  }

  let bestPt: Point2D = isPointInPolygon2D(centroid[0], centroid[1], polygon)
    ? centroid
    : [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2];
  let bestDist = isPointInPolygon2D(bestPt[0], bestPt[1], polygon)
    ? minDistToPolygonEdges(bestPt[0], bestPt[1], polygon)
    : -1;

  const steps = 10;
  for (let iy = 1; iy < steps; iy++) {
    const y = bounds.minY + (bounds.length * iy) / steps;
    for (let ix = 1; ix < steps; ix++) {
      const x = bounds.minX + (bounds.width * ix) / steps;
      if (!isPointInPolygon2D(x, y, polygon)) continue;
      const d = minDistToPolygonEdges(x, y, polygon);
      if (d > bestDist) {
        bestDist = d;
        bestPt = [x, y];
      }
    }
  }

  return [Number(bestPt[0].toFixed(2)), Number(bestPt[1].toFixed(2))];
}

export function computeWallLength(wall: Pick<WallData, 'start' | 'end'>): number {
  const dx = wall.end[0] - wall.start[0];
  const dy = wall.end[1] - wall.start[1];
  return Math.hypot(dx, dy);
}

export function recomputeRoomMetrics(room: RoomData): RoomData {
  const areaSqM = Number(computePolygonArea(room.polygon).toFixed(2));
  const bounds = computePolygonBounds(room.polygon);
  return {
    ...room,
    labelPosition: computeInteriorLabelPoint(room.polygon),
    width: Number(bounds.width.toFixed(2)),
    length: Number(bounds.length.toFixed(2)),
    areaSqM,
  };
}

export function sqMetersToSqFeet(sqm: number): number {
  return sqm * 10.7639104;
}

export function getFloorPlanCenter(rooms: RoomData[], walls: WallData[]): Point2D {
  const pts: Point2D[] = [];
  rooms.forEach((r) => pts.push(...r.polygon));
  walls.forEach((w) => {
    pts.push(w.start, w.end);
  });
  if (pts.length === 0) return [0, 0];
  const b = computePolygonBounds(pts);
  return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
}
