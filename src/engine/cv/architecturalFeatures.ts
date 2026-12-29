import type { Point2D, RoomData, WallData } from '../../types';

const HALF_WALL_ADJACENT_CATEGORIES = new Set<RoomData['category']>([
  'balcony',
  'garden',
  'landscape',
  'plaza',
  'walkway',
  'staircase',
  'outdoor_paved',
]);

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function signedTurnAngleDeg(a: Point2D, b: Point2D, c: Point2D): number {
  const v1x = b[0] - a[0];
  const v1y = b[1] - a[1];
  const v2x = c[0] - b[0];
  const v2y = c[1] - b[1];
  const len1 = Math.hypot(v1x, v1y);
  const len2 = Math.hypot(v2x, v2y);
  if (len1 < 1e-4 || len2 < 1e-4) return 0;
  const cross = v1x * v2y - v1y * v2x;
  const dot = v1x * v2x + v1y * v2y;
  return (Math.atan2(cross, dot) * 180) / Math.PI;
}

/**
 * Detects chains of short consecutive wall segments with consistent gentle turn angles
 * and annotates them with `curved: true`, `curveControl`, and a shared `curveGroupId`.
 */
export function fitCurvedWallChains(
  walls: WallData[],
  options: {
    maxSegmentLengthM?: number;
    minTurnDeg?: number;
    maxTurnDeg?: number;
    joinToleranceM?: number;
  } = {}
): { walls: WallData[]; curvedWallCount: number } {
  const maxSegLen = options.maxSegmentLengthM ?? 1.8;
  const minTurn = options.minTurnDeg ?? 4;
  const maxTurn = options.maxTurnDeg ?? 48;
  const joinTol = options.joinToleranceM ?? 0.22;

  const updated = walls.map((w) => ({ ...w }));
  const visited = new Set<number>();
  let curvedWallCount = 0;
  let groupCounter = 0;

  for (let i = 0; i < updated.length; i++) {
    if (visited.has(i)) continue;
    if (dist(updated[i].start, updated[i].end) > maxSegLen) continue;

    const chain: number[] = [i];
    visited.add(i);

    let extended = true;
    while (extended) {
      extended = false;
      const tail = updated[chain[chain.length - 1]];
      for (let j = 0; j < updated.length; j++) {
        if (visited.has(j)) continue;
        const cand = updated[j];
        if (dist(cand.start, cand.end) > maxSegLen) continue;
        if (dist(tail.end, cand.start) <= joinTol) {
          const turn = signedTurnAngleDeg(tail.start, tail.end, cand.end);
          if (Math.abs(turn) >= minTurn && Math.abs(turn) <= maxTurn) {
            chain.push(j);
            visited.add(j);
            extended = true;
            break;
          }
        }
      }
    }

    if (chain.length >= 3) {
      const groupId = `curve_${++groupCounter}`;
      const pStart = updated[chain[0]].start;
      const pEnd = updated[chain[chain.length - 1]].end;
      const midIdx = Math.floor(chain.length / 2);
      const pMid = updated[chain[midIdx]].end;
      // Quadratic Bézier control point passing through pMid at t = 0.5
      const control: Point2D = [
        2 * pMid[0] - 0.5 * (pStart[0] + pEnd[0]),
        2 * pMid[1] - 0.5 * (pStart[1] + pEnd[1]),
      ];

      for (const idx of chain) {
        updated[idx].curved = true;
        updated[idx].curveControl = control;
        updated[idx].curveGroupId = groupId;
        curvedWallCount++;
      }
    }
  }

  return { walls: updated, curvedWallCount };
}

/**
 * Classifies thin wall segments and segments bordering outdoor/semi-open spaces
 * (balcony, garden, porch/landscape, staircase) as suspected half-walls or railings.
 */
export function classifyHalfWallsAndRailings(
  walls: WallData[],
  rooms: RoomData[],
  defaultHalfWallHeightM = 1.1
): { walls: WallData[]; halfWallCount: number; railingCount: number } {
  if (walls.length === 0) return { walls, halfWallCount: 0, railingCount: 0 };

  const sortedThickness = walls
    .map((w) => w.thickness)
    .filter((t) => t > 0)
    .sort((a, b) => a - b);
  const medianThickness = sortedThickness[Math.floor(sortedThickness.length / 2)] ?? 0.15;

  let halfWallCount = 0;
  let railingCount = 0;

  const updated = walls.map((w) => {
    const mid: Point2D = [(w.start[0] + w.end[0]) * 0.5, (w.start[1] + w.end[1]) * 0.5];
    const isThin = w.thickness > 0 && w.thickness <= medianThickness * 0.65;

    let bordersOutdoor = false;
    let bordersEnclosed = false;

    for (const r of rooms) {
      if (r.wallIds.includes(w.id)) {
        if (HALF_WALL_ADJACENT_CATEGORIES.has(r.category)) bordersOutdoor = true;
        else bordersEnclosed = true;
        continue;
      }
      // Proximity fallback if wallIds are not fully populated
      for (let i = 0; i < r.polygon.length; i++) {
        const a = r.polygon[i];
        const b = r.polygon[(i + 1) % r.polygon.length];
        if (pointToSegmentDist(mid, a, b) <= 0.35) {
          if (HALF_WALL_ADJACENT_CATEGORIES.has(r.category)) bordersOutdoor = true;
          else bordersEnclosed = true;
          break;
        }
      }
    }

    if (w.isRailing) {
      railingCount++;
      return { ...w, height: Math.min(w.height, defaultHalfWallHeightM) };
    }

    if (isThin && bordersOutdoor && !bordersEnclosed) {
      railingCount++;
      return {
        ...w,
        isRailing: true,
        isSuspectedHalfWall: true,
        height: Math.min(w.height, defaultHalfWallHeightM),
      };
    }

    if (isThin || (bordersOutdoor && !bordersEnclosed)) {
      halfWallCount++;
      return {
        ...w,
        isSuspectedHalfWall: true,
      };
    }

    return w;
  });

  return { walls: updated, halfWallCount, railingCount };
}
