import type { Point2D } from '../../types';
import { computePolygonArea } from '../../utils/geometry2d.ts';

function segmentsIntersect(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): boolean {
  const ccw = (p1: Point2D, p2: Point2D, p3: Point2D) =>
    (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0]);
  return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
}

export function cleanPolygonVertices(poly: Point2D[]): Point2D[] {
  if (poly.length < 3) return poly;
  const deduped: Point2D[] = [];
  for (const pt of poly) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.04) {
      deduped.push(pt);
    }
  }
  if (deduped.length >= 2) {
    const first = deduped[0];
    const last = deduped[deduped.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 0.04) {
      deduped.pop();
    }
  }
  return deduped;
}

export function isValidRoomPolygon(poly: Point2D[]): { valid: boolean; reason?: string } {
  if (poly.length < 3) return { valid: false, reason: 'Fewer than 3 vertices' };
  const area = computePolygonArea(poly);
  if (area < 0.8) return { valid: false, reason: 'Zero or negligible area' };

  for (let i = 0; i < poly.length; i++) {
    const a1 = poly[i];
    const a2 = poly[(i + 1) % poly.length];
    for (let j = i + 2; j < poly.length; j++) {
      if (i === 0 && j === poly.length - 1) continue;
      const b1 = poly[j];
      const b2 = poly[(j + 1) % poly.length];
      if (segmentsIntersect(a1, a2, b1, b2)) {
        return { valid: false, reason: 'Self-intersecting boundary' };
      }
    }
  }
  return { valid: true };
}
