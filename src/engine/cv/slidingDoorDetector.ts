import type { OpeningData, OpeningKind, Point2D, RoomData, WallData } from '../../types';

function getBounds(polygon: Point2D[]) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of polygon) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Counts parallel thin track lines across the middle of an opening to distinguish
 * sliding doors/windows (2-3 parallel tracks) from single hinged doors or open passages.
 */
function countParallelTracksInSpan(
  neutralThinMask: Uint8Array,
  w: number,
  h: number,
  cxPx: number,
  cyPx: number,
  isHorizontalWall: boolean
): number {
  let transitions = 0;
  let prev = 0;
  const halfScan = 8;

  if (isHorizontalWall) {
    const x = Math.max(0, Math.min(w - 1, Math.round(cxPx)));
    for (let dy = -halfScan; dy <= halfScan; dy++) {
      const y = Math.max(0, Math.min(h - 1, Math.round(cyPx + dy)));
      const v = neutralThinMask[y * w + x];
      if (v === 1 && prev === 0) transitions++;
      prev = v;
    }
  } else {
    const y = Math.max(0, Math.min(h - 1, Math.round(cyPx)));
    for (let dx = -halfScan; dx <= halfScan; dx++) {
      const x = Math.max(0, Math.min(w - 1, Math.round(cxPx + dx)));
      const v = neutralThinMask[y * w + x];
      if (v === 1 && prev === 0) transitions++;
      prev = v;
    }
  }
  return transitions;
}

export function classifyOpenings(options: {
  openings: OpeningData[];
  walls: WallData[];
  rooms: RoomData[];
  neutralThinMask: Uint8Array;
  width: number;
  height: number;
  pixelsPerMeter: number;
}): OpeningData[] {
  const { openings, walls, rooms, neutralThinMask, width, height, pixelsPerMeter } = options;

  return openings.map((op) => {
    const wall = walls.find((wl) => wl.id === op.wallId);
    if (!wall) return op;

    const dx = wall.end[0] - wall.start[0];
    const dz = wall.end[1] - wall.start[1];
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    const oxM = wall.start[0] + ux * op.offsetMeters;
    const ozM = wall.start[1] + uz * op.offsetMeters;

    const isHorizontal = Math.abs(dx) >= Math.abs(dz);
    const trackCount = countParallelTracksInSpan(
      neutralThinMask,
      width,
      height,
      oxM * pixelsPerMeter,
      ozM * pixelsPerMeter,
      isHorizontal
    );

    // Find rooms adjacent to this opening
    const connectedRoomIds = rooms
      .filter((r) => {
        const b = getBounds(r.polygon);
        return (
          oxM >= b.minX - 0.6 &&
          oxM <= b.maxX + 0.6 &&
          ozM >= b.minY - 0.6 &&
          ozM <= b.maxY + 0.6
        );
      })
      .map((r) => r.id);

    const connectsOpenSpace = connectedRoomIds.some((id) => {
      const rm = rooms.find((r) => r.id === id);
      return rm?.spaceType === 'open' || rm?.category === 'balcony';
    });

    let nextType: OpeningKind = op.type;
    let panelCount = op.panelCount;
    let slidingDirection = op.slidingDirection;

    if (op.type !== 'window' && op.type !== 'sliding_window' && connectsOpenSpace && op.width >= 0.95) {
      nextType = 'sliding_door';
      panelCount = op.width >= 2.0 ? 3 : 2;
      slidingDirection = 'center';
    } else if (op.type === 'window' || wall.type === 'exterior') {
      if (trackCount >= 2) {
        nextType = op.width >= 1.5 && op.sillHeight < 0.2 ? 'sliding_door' : 'sliding_window';
        panelCount = op.width >= 2.0 ? 3 : 2;
        slidingDirection = 'left';
      }
    } else if (op.width >= 1.25) {
      if (trackCount >= 2) {
        nextType = 'sliding_door';
        panelCount = op.width >= 2.0 ? 3 : 2;
        slidingDirection = 'center';
      } else {
        nextType = 'open_passage';
      }
    }

    return {
      ...op,
      type: nextType,
      panelCount,
      slidingDirection,
      connectedRoomIds,
    };
  });
}
