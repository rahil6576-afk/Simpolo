import type { OpeningData, Point2D, RoomData, WallData, WallGraph } from '../../types';
import { isValidRoomPolygon } from '../cv/polygonValidation.ts';

export interface TopologyValidationIssue {
  id: string;
  objectId: string;
  category:
    | 'disconnected_wall'
    | 'opening_outside_wall'
    | 'invalid_polygon'
    | 'unclosed_room'
    | 'duplicate_wall';
  severity: 'error' | 'warning';
  coordinates: Point2D;
  evidence: string;
  suggestedCorrection: string;
}

/**
 * Validates wall graph connectivity, opening placement on host walls,
 * duplicate wall segments, and room polygon validity.
 */
export function validateArchitecturalTopology(options: {
  walls: WallData[];
  rooms: RoomData[];
  openings: OpeningData[];
  wallGraph?: WallGraph;
}): TopologyValidationIssue[] {
  const { walls, rooms, openings, wallGraph } = options;
  const issues: TopologyValidationIssue[] = [];
  const wallById = new Map(walls.map((w) => [w.id, w]));

  // 1. Check openings anchored to valid walls within wall bounds
  for (const op of openings) {
    const host = wallById.get(op.wallId);
    if (!host) {
      issues.push({
        id: `topo_op_missing_${op.id}`,
        objectId: op.id,
        category: 'opening_outside_wall',
        severity: 'error',
        coordinates: [0, 0],
        evidence: `Opening ${op.id} references missing wall ${op.wallId}`,
        suggestedCorrection: 'Re-attach opening to nearest wall or delete it.',
      });
      continue;
    }
    const len = Math.hypot(host.end[0] - host.start[0], host.end[1] - host.start[1]);
    if (op.offsetMeters < -0.1 || op.offsetMeters > len + 0.1) {
      issues.push({
        id: `topo_op_oob_${op.id}`,
        objectId: op.id,
        category: 'opening_outside_wall',
        severity: 'warning',
        coordinates: host.start,
        evidence: `Opening offset ${op.offsetMeters.toFixed(2)}m exceeds wall length ${len.toFixed(2)}m`,
        suggestedCorrection: 'Clamp opening offset inside host wall.',
      });
    }
  }

  // 2. Check disconnected interior walls
  for (const w of walls) {
    if (w.disconnected && !w.isRailing) {
      issues.push({
        id: `topo_wall_disc_${w.id}`,
        objectId: w.id,
        category: 'disconnected_wall',
        severity: 'warning',
        coordinates: [(w.start[0] + w.end[0]) * 0.5, (w.start[1] + w.end[1]) * 0.5],
        evidence: `Wall ${w.id} has free endpoints not connected to any junction`,
        suggestedCorrection: 'Extend to adjacent wall or remove if it is a furniture artifact.',
      });
    }
  }

  // 3. Check room polygon validity
  for (const r of rooms) {
    const v = isValidRoomPolygon(r.polygon);
    if (!v.valid) {
      issues.push({
        id: `topo_room_inv_${r.id}`,
        objectId: r.id,
        category: 'invalid_polygon',
        severity: 'error',
        coordinates: r.polygon[0] ?? [0, 0],
        evidence: v.reason ?? 'Invalid room polygon',
        suggestedCorrection: 'Adjust room polygon vertices in 2D Blueprint Editor.',
      });
    }
  }

  // 4. Check duplicate overlapping wall segments
  for (let i = 0; i < walls.length; i++) {
    const a = walls[i];
    if (a.isRailing) continue;
    for (let j = i + 1; j < walls.length; j++) {
      const b = walls[j];
      if (b.isRailing) continue;
      const sameDir =
        Math.hypot(a.start[0] - b.start[0], a.start[1] - b.start[1]) < 0.12 &&
        Math.hypot(a.end[0] - b.end[0], a.end[1] - b.end[1]) < 0.12;
      const revDir =
        Math.hypot(a.start[0] - b.end[0], a.start[1] - b.end[1]) < 0.12 &&
        Math.hypot(a.end[0] - b.start[0], a.end[1] - b.start[1]) < 0.12;
      if (sameDir || revDir) {
        issues.push({
          id: `topo_wall_dup_${a.id}_${b.id}`,
          objectId: b.id,
          category: 'duplicate_wall',
          severity: 'warning',
          coordinates: [(b.start[0] + b.end[0]) * 0.5, (b.start[1] + b.end[1]) * 0.5],
          evidence: `Wall ${b.id} overlaps duplicate wall ${a.id}`,
          suggestedCorrection: 'Remove duplicate wall segment in 2D Blueprint Editor.',
        });
      }
    }
  }

  // 5. Warn if wall graph has isolated free endpoints without junctions
  const freeNodes = (wallGraph?.nodes ?? []).filter((n) => n.junctionType === 'free');
  if (freeNodes.length > walls.length && walls.length > 0) {
    issues.push({
      id: 'topo_graph_fragmented',
      objectId: 'wall_graph',
      category: 'unclosed_room',
      severity: 'warning',
      coordinates: freeNodes[0].position,
      evidence: `${freeNodes.length} free endpoints across ${walls.length} walls`,
      suggestedCorrection: 'Bridge open doorway/wall gaps in 2D Blueprint Editor.',
    });
  }

  return issues;
}
