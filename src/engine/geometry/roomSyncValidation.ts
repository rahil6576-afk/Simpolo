import type { FloorPlanModel, SurfaceAssignment } from '../../types';
import {
  computeInteriorLabelPoint,
  computePolygonArea,
  isPointInPolygon2D,
} from '../../utils/geometry2d.ts';
import { buildRoomFloorGeometry } from './houseGeometryBuilder.ts';

export interface RoomSyncReport {
  valid: boolean;
  roomCount: number;
  uniqueIdCount: number;
  issues: string[];
}

/**
 * Validates the Single Source of Truth across sidebar room entries,
 * 2D polygons, interior label anchors, 3D floor meshes, and tile assignments.
 */
export function validateRoomSynchronization(
  plan: FloorPlanModel,
  assignments: Record<string, SurfaceAssignment>
): RoomSyncReport {
  const issues: string[] = [];
  const seenIds = new Set<string>();

  for (const room of plan.rooms) {
    if (!room.id || seenIds.has(room.id)) {
      issues.push(`Duplicate or empty room ID: "${room.id}"`);
    }
    seenIds.add(room.id);

    if (room.polygon.length < 3) {
      issues.push(`Room "${room.name}" (${room.id}) has invalid polygon (< 3 vertices)`);
      continue;
    }

    const expectedArea = Number(computePolygonArea(room.polygon).toFixed(2));
    if (Math.abs(expectedArea - room.areaSqM) > 0.05) {
      issues.push(
        `Area mismatch for "${room.name}" (${room.id}): stored ${room.areaSqM}m² vs geometry ${expectedArea}m²`
      );
    }

    const labelPt = room.labelPosition ?? computeInteriorLabelPoint(room.polygon);
    if (!isPointInPolygon2D(labelPt[0], labelPt[1], room.polygon)) {
      issues.push(`Label anchor for "${room.name}" (${room.id}) lies outside its polygon`);
    }

    const floorGeo = buildRoomFloorGeometry(room.polygon);
    const posAttr = floorGeo.getAttribute('position');
    if (!posAttr || posAttr.count < 3) {
      issues.push(`3D floor geometry failed for "${room.name}" (${room.id})`);
    }
    floorGeo.dispose();
  }

  for (const surfaceId of Object.keys(assignments)) {
    if (surfaceId.endsWith('::floor')) {
      const roomId = surfaceId.slice(0, -'::floor'.length);
      if (!seenIds.has(roomId)) {
        issues.push(`Orphan floor material assignment "${surfaceId}" has no matching room`);
      }
    }
  }

  return {
    valid: issues.length === 0,
    roomCount: plan.rooms.length,
    uniqueIdCount: seenIds.size,
    issues,
  };
}
