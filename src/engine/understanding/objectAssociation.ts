import type { RoomData, WallData } from '../../types';
import { computePolygonBounds, isPointInPolygon2D } from '../../utils/geometry2d.ts';
import type { FusedDetection } from './detectionRegistry.ts';

/**
 * Associates fused detections (openings, columns, lifts, etc.) with their host wallId
 * and adjacent roomIds in world-meter coordinates.
 */
export function associateDetectionsToWallsAndRooms(options: {
  detections: FusedDetection[];
  walls: WallData[];
  rooms: RoomData[];
  pixelsPerMeter: number;
}): FusedDetection[] {
  const { detections, walls, rooms, pixelsPerMeter } = options;

  return detections.map((det) => {
    const wx = det.center[0] / pixelsPerMeter;
    const wz = det.center[1] / pixelsPerMeter;

    let bestWallId: string | undefined;
    let bestDist = 0.65;
    for (const wl of walls) {
      const dx = wl.end[0] - wl.start[0];
      const dz = wl.end[1] - wl.start[1];
      const lSq = dx * dx + dz * dz;
      const t = lSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((wx - wl.start[0]) * dx + (wz - wl.start[1]) * dz) / lSq));
      const d = Math.hypot(wx - (wl.start[0] + dx * t), wz - (wl.start[1] + dz * t));
      if (d < bestDist) {
        bestDist = d;
        bestWallId = wl.id;
      }
    }

    const adjacentRoomIds = rooms
      .filter((r) => {
        if (isPointInPolygon2D(wx, wz, r.polygon)) return true;
        const b = computePolygonBounds(r.polygon);
        return wx >= b.minX - 0.5 && wx <= b.maxX + 0.5 && wz >= b.minY - 0.5 && wz <= b.maxY + 0.5;
      })
      .map((r) => r.id);

    return {
      ...det,
      hostWallId: bestWallId,
      adjacentRoomIds,
      uncertain: det.uncertain || (!bestWallId && det.kind !== 'furniture' && det.kind !== 'column'),
    };
  });
}
