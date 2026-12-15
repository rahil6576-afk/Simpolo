import * as THREE from 'three';
import type { OpeningData, Point2D, WallData } from '../../types';

/**
 * Builds an upward-facing Three.js BufferGeometry for an arbitrary 2D room polygon
 * with exact world-meter UVs (1 UV unit = 1 meter).
 */
export function buildRoomFloorGeometry(polygon: Point2D[]): THREE.BufferGeometry {
  if (polygon.length < 3) {
    return new THREE.BufferGeometry();
  }

  const shape = new THREE.Shape();
  // Map (x, z) -> (x, -z) in 2D shape space so rotateX(-PI/2) places it at (x, 0, z)
  shape.moveTo(polygon[0][0], -polygon[0][1]);
  for (let i = 1; i < polygon.length; i++) {
    shape.lineTo(polygon[i][0], -polygon[i][1]);
  }
  shape.closePath();

  const geom = new THREE.ShapeGeometry(shape, 1);
  geom.rotateX(-Math.PI / 2);

  // Overwrite UVs to exact world meters (x, z)
  const pos = geom.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uvs[i * 2] = x;
    uvs[i * 2 + 1] = z;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds an extruded 3D wall geometry in local coordinates:
 * - X: 0 .. wallLength (meters)
 * - Y: 0 .. wall.height (meters)
 * - Z: -wall.thickness/2 .. +wall.thickness/2 (meters)
 * Punches clean rectangular holes for all doors and windows on this wall,
 * and sets world-meter UVs so wall tiles scale accurately.
 */
export function buildWallGeometry(
  wall: WallData,
  openings: OpeningData[]
): { geometry: THREE.BufferGeometry; length: number; angleRad: number } {
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[1] - wall.start[1];
  const length = Math.max(0.05, Math.hypot(dx, dz));
  const angleRad = Math.atan2(dz, dx);

  const halfThick = wall.thickness * 0.5;
  const shape = new THREE.Shape();
  // Extend start & end by half wall thickness so L-corners & T-junctions meet flush without corner notches
  shape.moveTo(-halfThick, 0);
  shape.lineTo(length + halfThick, 0);
  shape.lineTo(length + halfThick, wall.height);
  shape.lineTo(-halfThick, wall.height);
  shape.closePath();

  for (const op of openings) {
    const halfW = op.width / 2;
    const x0 = Math.max(0.04, op.offsetMeters - halfW);
    const x1 = Math.min(length - 0.04, op.offsetMeters + halfW);
    const y0 = Math.max(0, op.sillHeight);
    const y1 = Math.min(wall.height - 0.05, op.sillHeight + op.height);

    if (x1 - x0 > 0.1 && y1 - y0 > 0.1) {
      const hole = new THREE.Path();
      hole.moveTo(x0, y0);
      hole.lineTo(x1, y0);
      hole.lineTo(x1, y1);
      hole.lineTo(x0, y1);
      hole.closePath();
      shape.holes.push(hole);
    }
  }

  const extrudeGeom = new THREE.ExtrudeGeometry(shape, {
    depth: wall.thickness,
    bevelEnabled: false,
    curveSegments: 1,
  });

  // Center thickness around Z = 0
  extrudeGeom.translate(0, 0, -wall.thickness / 2);

  // Recompute UVs in meters using face normal box projection
  const nonIndexed = extrudeGeom.index ? extrudeGeom.toNonIndexed() : extrudeGeom;
  nonIndexed.computeVertexNormals();

  const pos = nonIndexed.attributes.position;
  const norm = nonIndexed.attributes.normal;
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));

    if (ny > nx && ny > nz) {
      // Top/bottom cap
      uvs[i * 2] = px;
      uvs[i * 2 + 1] = pz;
    } else if (nx > nz) {
      // End caps
      uvs[i * 2] = pz;
      uvs[i * 2 + 1] = py;
    } else {
      // Main wall faces
      uvs[i * 2] = px;
      uvs[i * 2 + 1] = py;
    }
  }

  nonIndexed.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return { geometry: nonIndexed, length, angleRad };
}
