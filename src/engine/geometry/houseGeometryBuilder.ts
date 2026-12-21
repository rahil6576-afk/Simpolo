import * as THREE from 'three';
import type { OpeningData, Point2D, WallData } from '../../types';

/**
 * Builds an upward-facing Three.js BufferGeometry for an arbitrary 2D room polygon
 * with exact world-meter UVs (1 UV unit = 1 meter).
 */
export function buildRoomFloorGeometry(polygon: Point2D[]): THREE.BufferGeometry {
  const cleanPoly: Point2D[] = [];
  for (const pt of polygon) {
    const prev = cleanPoly[cleanPoly.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.005) {
      cleanPoly.push(pt);
    }
  }
  if (
    cleanPoly.length > 2 &&
    Math.hypot(
      cleanPoly[0][0] - cleanPoly[cleanPoly.length - 1][0],
      cleanPoly[0][1] - cleanPoly[cleanPoly.length - 1][1]
    ) <= 0.005
  ) {
    cleanPoly.pop();
  }
  if (cleanPoly.length < 3) {
    return new THREE.BufferGeometry();
  }

  const shape = new THREE.Shape();
  // Map (x, z) -> (x, -z) in 2D shape space so rotateX(-PI/2) places it at (x, 0, z)
  shape.moveTo(cleanPoly[0][0], -cleanPoly[0][1]);
  for (let i = 1; i < cleanPoly.length; i++) {
    shape.lineTo(cleanPoly[i][0], -cleanPoly[i][1]);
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

  if (wall.curved && wall.curveControl) {
    const segments = 16;
    const cosA = Math.cos(-angleRad);
    const sinA = Math.sin(-angleRad);
    const toLocal = (wx: number, wz: number): [number, number] => {
      const rx = wx - wall.start[0];
      const rz = wz - wall.start[1];
      return [rx * cosA - rz * sinA, rx * sinA + rz * cosA];
    };
    const [cx, cz] = toLocal(wall.curveControl[0], wall.curveControl[1]);
    const [ex, ez] = toLocal(wall.end[0], wall.end[1]);

    const pts: [number, number][] = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const mt = 1 - t;
      pts.push([
        2 * mt * t * cx + t * t * ex,
        2 * mt * t * cz + t * t * ez,
      ]);
    }

    const halfThick = wall.thickness * 0.5;
    const leftPts: [number, number][] = [];
    const rightPts: [number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const tx = next[0] - prev[0];
      const tz = next[1] - prev[1];
      const tLen = Math.max(1e-5, Math.hypot(tx, tz));
      const nx = -tz / tLen;
      const nz = tx / tLen;
      leftPts.push([pts[i][0] + nx * halfThick, pts[i][1] + nz * halfThick]);
      rightPts.push([pts[i][0] - nx * halfThick, pts[i][1] - nz * halfThick]);
    }

    const shape = new THREE.Shape();
    shape.moveTo(leftPts[0][0], -leftPts[0][1]);
    for (let i = 1; i < leftPts.length; i++) {
      shape.lineTo(leftPts[i][0], -leftPts[i][1]);
    }
    for (let i = rightPts.length - 1; i >= 0; i--) {
      shape.lineTo(rightPts[i][0], -rightPts[i][1]);
    }
    shape.closePath();

    const extrudeGeom = new THREE.ExtrudeGeometry(shape, {
      depth: wall.height,
      bevelEnabled: false,
      curveSegments: 1,
    });
    extrudeGeom.rotateX(-Math.PI / 2);
    const nonIndexed = extrudeGeom.index ? extrudeGeom.toNonIndexed() : extrudeGeom;
    nonIndexed.computeVertexNormals();
    const pos = nonIndexed.attributes.position;
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uvs[i * 2] = pos.getX(i);
      uvs[i * 2 + 1] = pos.getY(i);
    }
    nonIndexed.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    return { geometry: nonIndexed, length, angleRad };
  }

  const halfThick = wall.thickness * 0.5;
  const shape = new THREE.Shape();

  interface Span {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
  }

  const floorNotches: Span[] = [];
  const windowHoles: Span[] = [];

  for (const op of openings) {
    const halfW = op.width / 2;
    const x0 = Math.max(0.02, op.offsetMeters - halfW);
    const x1 = Math.min(length - 0.02, op.offsetMeters + halfW);
    const y0 = Math.max(0, op.sillHeight);
    const y1 = Math.min(wall.height - 0.05, op.sillHeight + op.height);

    if (x1 - x0 <= 0.1 || y1 - y0 <= 0.1) continue;
    if (y0 <= 0.02) {
      floorNotches.push({ x0, x1, y0: 0, y1 });
    } else {
      windowHoles.push({ x0, x1, y0: Math.max(0.04, y0), y1 });
    }
  }

  // Merge overlapping floor-level door notches so the outer wall contour never self-intersects
  floorNotches.sort((a, b) => a.x0 - b.x0);
  const mergedNotches: Span[] = [];
  for (const n of floorNotches) {
    const prev = mergedNotches[mergedNotches.length - 1];
    if (prev && n.x0 <= prev.x1 + 0.02) {
      prev.x1 = Math.max(prev.x1, n.x1);
      prev.y1 = Math.max(prev.y1, n.y1);
    } else {
      mergedNotches.push({ ...n });
    }
  }

  // Extend start & end by half wall thickness so L-corners & T-junctions meet flush without corner notches
  shape.moveTo(-halfThick, 0);
  for (const n of mergedNotches) {
    shape.lineTo(n.x0, 0);
    shape.lineTo(n.x0, n.y1);
    shape.lineTo(n.x1, n.y1);
    shape.lineTo(n.x1, 0);
  }
  shape.lineTo(length + halfThick, 0);
  shape.lineTo(length + halfThick, wall.height);
  shape.lineTo(-halfThick, wall.height);
  shape.closePath();

  // Merge overlapping window holes so ExtrudeGeometry / Earcut never sees intersecting holes
  windowHoles.sort((a, b) => a.x0 - b.x0);
  const mergedHoles: Span[] = [];
  for (const h of windowHoles) {
    const prev = mergedHoles[mergedHoles.length - 1];
    if (prev && h.x0 <= prev.x1 + 0.02) {
      prev.x1 = Math.max(prev.x1, h.x1);
      prev.y0 = Math.min(prev.y0, h.y0);
      prev.y1 = Math.max(prev.y1, h.y1);
    } else {
      mergedHoles.push({ ...h });
    }
  }

  for (const h of mergedHoles) {
    const hole = new THREE.Path();
    hole.moveTo(h.x0, h.y0);
    hole.lineTo(h.x1, h.y0);
    hole.lineTo(h.x1, h.y1);
    hole.lineTo(h.x0, h.y1);
    hole.closePath();
    shape.holes.push(hole);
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

/**
 * Prevents perpendicular walls from poking through door/window openings and
 * ensures overlapping parallel walls inherit matching cutouts so no solid wall
 * ever blocks a door frame in 3D.
 */
export function resolveWallOpeningIntersections(
  walls: WallData[],
  openings: OpeningData[]
): { walls: WallData[]; openingsByWall: Map<string, OpeningData[]> } {
  const openingsByWall = new Map<string, OpeningData[]>();
  for (const w of walls) {
    openingsByWall.set(w.id, []);
  }
  const wallById = new Map(walls.map((w) => [w.id, w]));
  for (const op of openings) {
    const list = openingsByWall.get(op.wallId);
    if (list) list.push(op);
  }

  let resolvedWalls = walls.map((w) => ({ ...w, start: [...w.start] as Point2D, end: [...w.end] as Point2D }));

  for (const op of openings) {
    const host = wallById.get(op.wallId);
    if (!host) continue;

    const hdx = host.end[0] - host.start[0];
    const hdz = host.end[1] - host.start[1];
    const hLen = Math.hypot(hdx, hdz);
    if (hLen < 0.05) continue;

    const tx = hdx / hLen;
    const tz = hdz / hLen;
    const nx = -tz;
    const nz = tx;
    const opCx = host.start[0] + tx * op.offsetMeters;
    const opCz = host.start[1] + tz * op.offsetMeters;
    const halfW = op.width * 0.5;
    const clearanceN = host.thickness * 0.5 + 0.04;

    const nextWalls: WallData[] = [];
    for (const w of resolvedWalls) {
      if (w.id === host.id || w.isRailing) {
        nextWalls.push(w);
        continue;
      }

      const wdx = w.end[0] - w.start[0];
      const wdz = w.end[1] - w.start[1];
      const wLen = Math.hypot(wdx, wdz);
      if (wLen < 0.05) continue;

      const wx = wdx / wLen;
      const wz = wdz / wLen;
      const parallelDot = Math.abs(wx * tx + wz * tz);

      // Project w.start and w.end into host opening local coordinates (u along host, v normal to host)
      const u0 = (w.start[0] - opCx) * tx + (w.start[1] - opCz) * tz;
      const v0 = (w.start[0] - opCx) * nx + (w.start[1] - opCz) * nz;
      const u1 = (w.end[0] - opCx) * tx + (w.end[1] - opCz) * tz;
      const v1 = (w.end[0] - opCx) * nx + (w.end[1] - opCz) * nz;

      if (parallelDot > 0.94) {
        // Nearly parallel overlapping wall: if collinear within wall thickness, mirror the cutout
        const avgV = (Math.abs(v0) + Math.abs(v1)) * 0.5;
        if (avgV <= (host.thickness + w.thickness) * 0.5 + 0.05) {
          const opCenterProj = ((opCx - w.start[0]) * wx + (opCz - w.start[1]) * wz);
          if (opCenterProj + halfW > 0.05 && opCenterProj - halfW < wLen - 0.05) {
            const list = openingsByWall.get(w.id) ?? [];
            list.push({ ...op, id: `${op.id}_dup_${w.id}`, wallId: w.id, offsetMeters: opCenterProj });
            openingsByWall.set(w.id, list);
          }
        }
        nextWalls.push(w);
        continue;
      }

      // Non-parallel wall: check if segment intersects the opening clearance rectangle
      // Quick bounding reject along u
      if (Math.max(u0, u1) < -halfW + 0.03 || Math.min(u0, u1) > halfW - 0.03) {
        nextWalls.push(w);
        continue;
      }
      if (Math.max(v0, v1) < -clearanceN || Math.min(v0, v1) > clearanceN) {
        nextWalls.push(w);
        continue;
      }

      // Check if an endpoint sits inside the opening or the segment crosses v=0 inside (-halfW, +halfW)
      const startInside = Math.abs(u0) < halfW - 0.02 && Math.abs(v0) < clearanceN;
      const endInside = Math.abs(u1) < halfW - 0.02 && Math.abs(v1) < clearanceN;
      const crossesHost = (v0 <= -clearanceN && v1 >= clearanceN) || (v1 <= -clearanceN && v0 >= clearanceN);

      if (!startInside && !endInside && !crossesHost) {
        nextWalls.push(w);
        continue;
      }

      const dv = v1 - v0;
      if (Math.abs(dv) < 1e-4) {
        nextWalls.push(w);
        continue;
      }

      const tNeg = (-clearanceN - v0) / dv;
      const tPos = (clearanceN - v0) / dv;
      const tEnter = Math.max(0, Math.min(tNeg, tPos));
      const tExit = Math.min(1, Math.max(tNeg, tPos));

      const uAtMid = u0 + (u1 - u0) * ((tEnter + tExit) * 0.5);
      if (Math.abs(uAtMid) >= halfW - 0.02) {
        nextWalls.push(w);
        continue;
      }

      // Trim or split w outside [tEnter, tExit]
      if (tEnter > 0.03) {
        const segEnd: Point2D = [w.start[0] + wdx * tEnter, w.start[1] + wdz * tEnter];
        if (Math.hypot(segEnd[0] - w.start[0], segEnd[1] - w.start[1]) >= 0.08) {
          nextWalls.push({ ...w, id: `${w.id}_a`, end: segEnd });
          openingsByWall.set(`${w.id}_a`, openingsByWall.get(w.id) ?? []);
        }
      }
      if (tExit < 0.97) {
        const segStart: Point2D = [w.start[0] + wdx * tExit, w.start[1] + wdz * tExit];
        if (Math.hypot(w.end[0] - segStart[0], w.end[1] - segStart[1]) >= 0.08) {
          const splitId = tEnter > 0.03 ? `${w.id}_b` : w.id;
          nextWalls.push({ ...w, id: splitId, start: segStart });
          openingsByWall.set(splitId, openingsByWall.get(w.id) ?? []);
        }
      }
    }
    resolvedWalls = nextWalls;
  }

  return { walls: resolvedWalls, openingsByWall };
}

/**
 * Validates that a generated Three.js BufferGeometry has finite positions and UVs
 * before rendering or GLB export.
 */
export function validateBufferGeometry(geom: THREE.BufferGeometry): {
  valid: boolean;
  vertexCount: number;
  reason?: string;
} {
  const pos = geom.attributes.position;
  if (!pos || pos.count < 3) {
    return { valid: false, vertexCount: pos?.count ?? 0, reason: 'Insufficient vertices' };
  }
  for (let i = 0; i < pos.count; i++) {
    if (!Number.isFinite(pos.getX(i)) || !Number.isFinite(pos.getY(i)) || !Number.isFinite(pos.getZ(i))) {
      return { valid: false, vertexCount: pos.count, reason: 'Non-finite vertex position' };
    }
  }
  const uv = geom.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      if (!Number.isFinite(uv.getX(i)) || !Number.isFinite(uv.getY(i))) {
        return { valid: false, vertexCount: pos.count, reason: 'Non-finite UV coordinate' };
      }
    }
  }
  return { valid: true, vertexCount: pos.count };
}
