import type { OpeningData, Point2D, WallData } from '../../types';

function distPointToSegment(p: Point2D, a: Point2D, b: Point2D): { dist: number; t: number } {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const wx = p[0] - a[0];
  const wz = p[1] - a[1];
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-8) return { dist: Math.hypot(wx, wz), t: 0 };
  const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq));
  const projX = a[0] + t * vx;
  const projZ = a[1] + t * vz;
  return { dist: Math.hypot(p[0] - projX, p[1] - projZ), t };
}

/**
 * Checks if a camera position [x, z] with collision radius collides with any solid wall,
 * allowing passage through door openings.
 */
export function resolveWalkthroughCollision(
  currentPos: Point2D,
  nextPos: Point2D,
  walls: WallData[],
  openings: OpeningData[],
  radius = 0.28,
  closedDoorIds: string[] = []
): Point2D {
  let candidate: Point2D = [nextPos[0], nextPos[1]];

  for (const wall of walls) {
    const wallLen = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]);
    if (wallLen < 0.05) continue;

    const { dist, t } = distPointToSegment(candidate, wall.start, wall.end);
    const minDist = wall.thickness * 0.5 + radius;

    if (dist < minDist) {
      // Check if t*wallLen falls inside a door opening
      const posAlongWall = t * wallLen;
      const doors = openings.filter(
        (o) =>
          o.wallId === wall.id &&
          !closedDoorIds.includes(o.id) &&
          (o.type === 'door' || o.type === 'sliding_door' || o.type === 'open_passage')
      );
      const inDoorway = doors.some((d) => {
        const half = Math.max(0.25, d.width * 0.5 - 0.08);
        return Math.abs(posAlongWall - d.offsetMeters) <= half;
      });

      if (!inDoorway) {
        // Push out along wall normal or revert axis
        const dx = wall.end[0] - wall.start[0];
        const dz = wall.end[1] - wall.start[1];
        const nx = -dz / wallLen;
        const nz = dx / wallLen;
        const side =
          (currentPos[0] - wall.start[0]) * nx + (currentPos[1] - wall.start[1]) * nz >= 0
            ? 1
            : -1;
        const push = minDist - dist + 0.005;
        candidate = [candidate[0] + nx * side * push, candidate[1] + nz * side * push];
      }
    }
  }

  return candidate;
}
