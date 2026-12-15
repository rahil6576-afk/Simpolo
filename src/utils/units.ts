import type { Point2D } from '../types';

export type DisplayUnit = 'm' | 'cm' | 'ft';

export function formatLength(meters: number, unit: DisplayUnit): string {
  if (unit === 'cm') {
    return `${Math.round(meters * 100)} cm`;
  }
  if (unit === 'ft') {
    const totalInches = Math.round(meters / 0.0254);
    const feet = Math.floor(totalInches / 12);
    const inches = totalInches % 12;
    return inches === 0 ? `${feet}'` : `${feet}'${inches}"`;
  }
  return `${meters.toFixed(2)} m`;
}

export function formatArea(areaSqM: number, unit: DisplayUnit): string {
  if (unit === 'ft') {
    const sqFt = areaSqM * 10.7639104;
    return `${sqFt.toFixed(0)} sq.ft`;
  }
  return `${areaSqM.toFixed(1)} m²`;
}

export function isRectangularPolygon(polygon: Point2D[]): boolean {
  if (polygon.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const p0 = polygon[i];
    const p1 = polygon[(i + 1) % 4];
    const p2 = polygon[(i + 2) % 4];
    const v1x = p1[0] - p0[0];
    const v1y = p1[1] - p0[1];
    const v2x = p2[0] - p1[0];
    const v2y = p2[1] - p1[1];
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 0.05 || len2 < 0.05) return false;
    const dot = Math.abs((v1x * v2x + v1y * v2y) / (len1 * len2));
    if (dot > 0.12) return false;
  }
  return true;
}
